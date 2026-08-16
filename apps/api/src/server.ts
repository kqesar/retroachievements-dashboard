import { buildApp, createLogger } from './app.ts';
import { seedAdmin } from './auth/seed.ts';
import { purgeExpiredSessions } from './auth/sessions.ts';
import { loadConfig } from './config.ts';
import { SecretBox } from './crypto/secret-box.ts';
import { checkpoint, openDatabase } from './db/index.ts';
import { SseHub } from './events/hub.ts';
import { purgeOldEvents } from './events/store.ts';
import { Poller } from './poller/scheduler.ts';
import { createRaClient } from './ra/factory.ts';

const config = loadConfig();
const db = openDatabase(config.databasePath);
const secretBox = new SecretBox(config.credentialsSecret);
const raClient = createRaClient(config);
const hub = new SseHub();
const logger = createLogger(config);
const poller = new Poller({ db, box: secretBox, raClient, hub, config, log: logger });

const app = await buildApp({ config, db, secretBox, raClient, hub, poller, logger });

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
