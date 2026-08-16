import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import Fastify from 'fastify';
import authPlugin from './auth/plugin.ts';
import { seedAdmin } from './auth/seed.ts';
import { purgeExpiredSessions } from './auth/sessions.ts';
import { loadConfig } from './config.ts';
import { SecretBox } from './crypto/secret-box.ts';
import { checkpoint, openDatabase } from './db/index.ts';
import { SseHub } from './events/hub.ts';
import { purgeOldEvents } from './events/store.ts';
import { Poller } from './poller/scheduler.ts';
import { createRaClient } from './ra/factory.ts';
import { authRoutes } from './routes/auth.ts';
import { credentialsRoutes } from './routes/credentials.ts';
import { dashboardRoutes } from './routes/dashboard.ts';
import { streamRoutes } from './routes/stream.ts';
import { subscriptionRoutes } from './routes/subscriptions.ts';

const config = loadConfig();
const db = openDatabase(config.databasePath);
const secretBox = new SecretBox(config.credentialsSecret);
const raClient = createRaClient(config);
const hub = new SseHub();

const app = Fastify({
  logger: {
    level: config.logLevel,
    // Structured JSON is the zero-cost prerequisite for observability; see
    // docs/observability.md. Secrets must never reach a log line.
    redact: {
      paths: [
        'req.headers.cookie',
        'req.headers.authorization',
        '*.apiKey',
        '*.password',
        '*.newPassword',
        '*.currentPassword',
      ],
      censor: '[redacted]',
    },
  },
  // Two nginx layers sit in front in production (host vhost + web container),
  // so X-Forwarded-* must be trusted for Secure cookies and per-IP rate limits.
  trustProxy: true,
  genReqId: () => crypto.randomUUID(),
});

const poller = new Poller({ db, box: secretBox, raClient, hub, config, log: app.log });

await app.register(helmet, {
  // The SPA ships hashed assets and CSS Modules, so nothing needs to be inline.
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'"],
      imgSrc: ["'self'", 'https://media.retroachievements.org', 'data:'],
      connectSrc: ["'self'"],
      frameAncestors: ["'none'"],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
    },
  },
  // HSTS belongs to the host nginx, which terminates TLS.
  strictTransportSecurity: false,
  referrerPolicy: { policy: 'no-referrer' },
  // Helmet defaults to SAMEORIGIN; DENY is the stricter pair for the CSP
  // frame-ancestors directive above, and covers browsers that ignore CSP.
  xFrameOptions: { action: 'deny' },
});

await app.register(rateLimit, {
  global: true,
  max: 300,
  timeWindow: '1 minute',
  // In-process store: a single instance by design, so no Redis needed.
  keyGenerator: (request) => request.ip,
  // An SSE stream is one long-lived request; counting it would be meaningless.
  allowList: (request) => request.url.startsWith('/api/stream'),
});

await app.register(authPlugin, { db, config });
await app.register(authRoutes(db), { prefix: '/api/auth' });
await app.register(credentialsRoutes(db, secretBox, raClient), { prefix: '/api/credentials' });
await app.register(subscriptionRoutes(db, secretBox, raClient, hub), {
  prefix: '/api/subscriptions',
});
await app.register(dashboardRoutes(db), { prefix: '/api/dashboard' });
await app.register(streamRoutes(db, hub, poller), { prefix: '/api/stream' });

app.get('/api/health', async () => ({
  status: 'ok',
  uptime: Math.round(process.uptime()),
  streams: hub.size,
}));

await seedAdmin(db, config, app.log);

// Cheap housekeeping; hourly is plenty for a handful of users.
const housekeeping = setInterval(
  () => {
    const sessions = purgeExpiredSessions(db);
    const events = purgeOldEvents(db, config.eventsRetentionDays);
    if (sessions > 0 || events > 0) app.log.debug({ sessions, events }, 'housekeeping');
  },
  60 * 60 * 1000,
);
housekeeping.unref();

if (config.pollerEnabled) poller.start();
else app.log.warn('poller disabled (POLLER_ENABLED=false)');

async function start(): Promise<void> {
  try {
    await app.listen({ host: config.host, port: config.port });
  } catch (error) {
    app.log.error(error, 'failed to start server');
    process.exit(1);
  }
}

let shuttingDown = false;
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    if (shuttingDown) return;
    shuttingDown = true;
    app.log.info({ signal }, 'shutting down');

    poller.stop();
    // Open SSE streams would otherwise keep the server from closing.
    hub.closeAll();

    app
      .close()
      .then(() => {
        // Fold the WAL back into the main file so the volume holds one
        // self-contained database when the container stops.
        checkpoint(db);
        db.close();
        process.exit(0);
      })
      .catch(() => process.exit(1));
  });
}

await start();
