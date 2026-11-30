import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify';
import { pino } from 'pino';
import authPlugin from './auth/plugin.ts';
import type { TConfig } from './config.ts';
import type { SecretBox } from './crypto/secret-box.ts';
import type { TDatabase } from './db/index.ts';
import type { SseHub } from './events/hub.ts';
import type { Poller } from './poller/scheduler.ts';
import type { IRaClient } from './ra/types.ts';
import { authRoutes } from './routes/auth.ts';
import { credentialsRoutes } from './routes/credentials.ts';
import { dashboardRoutes } from './routes/dashboard.ts';
import { gameRoutes } from './routes/games.ts';
import { streamRoutes } from './routes/stream.ts';
import { subscriptionRoutes } from './routes/subscriptions.ts';

export interface IAppDeps {
  config: TConfig;
  db: TDatabase;
  secretBox: SecretBox;
  raClient: IRaClient;
  hub: SseHub;
  poller: Poller;
  /**
   * Shared by the HTTP server and the poller. `server.ts` builds it up front
   * because the Poller needs a logger before the app exists, and the app needs
   * the Poller — passing one instance in breaks that cycle.
   */
  logger: FastifyBaseLogger;
}

/**
 * The application logger.
 *
 * Structured JSON is the zero-cost prerequisite for observability; see
 * docs/observability.md. Secrets must never reach a log line, hence the redact
 * list — it covers both the inbound headers and the field names our own routes
 * log objects under.
 */
export function createLogger(config: TConfig): FastifyBaseLogger {
  return pino({
    level: config.logLevel,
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
  });
}

/**
 * Builds the HTTP surface and nothing else.
 *
 * Composition (config, database, poller lifecycle, signal handling) lives in
 * `server.ts`. Keeping this function free of side effects is what lets a test
 * drive a real route: importing the module must not open a socket, seed a user
 * or start a background timer.
 */
export async function buildApp(deps: IAppDeps): Promise<FastifyInstance> {
  const { config, db, secretBox, raClient, hub, poller } = deps;

  const app = Fastify({
    loggerInstance: deps.logger,
    // A hop count, never `true`: both nginx layers append to X-Forwarded-For,
    // so trusting every entry let a client prepend its own and choose its
    // `request.ip`, escaping the per-IP login limit. Fastify 5 refuses a numeric
    // `trustProxy` because a count cannot vouch for the peer; this function
    // restores hop semantics, which holds here because only the web container
    // can reach the API (compose `expose`, never `ports`).
    trustProxy: (_address: string, hop: number) => hop < config.trustProxyHops,
    genReqId: () => crypto.randomUUID(),
  });

  await app.register(helmet, {
    // The SPA ships hashed assets and CSS Modules, so nothing needs to be inline.
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        // Two distinct hosts: badges and game icons live on media.*, console icons
        // on static.*. Missing one fails silently — the image just never renders.
        imgSrc: [
          "'self'",
          'https://media.retroachievements.org',
          'https://static.retroachievements.org',
          'data:',
        ],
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
  await app.register(gameRoutes(db, secretBox, raClient, poller, config), {
    prefix: '/api/games',
  });
  await app.register(streamRoutes(db, hub, poller), { prefix: '/api/stream' });

  app.get('/api/health', async () => ({
    status: 'ok',
    uptime: Math.round(process.uptime()),
    streams: hub.size,
  }));

  return app;
}
