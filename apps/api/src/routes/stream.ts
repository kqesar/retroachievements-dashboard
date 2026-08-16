import type { FastifyPluginAsync } from 'fastify';
import type { TDatabase } from '../db/index.ts';
import type { ISseConnection, SseHub } from '../events/hub.ts';
import { formatFrame } from '../events/hub.ts';
import { readEventsSince } from '../events/store.ts';
import { subscribedAccountIds, wakeAccountsFor } from '../poller/repository.ts';
import type { Poller } from '../poller/scheduler.ts';

/** Told to the browser as its reconnect delay. */
const RETRY_MS = 3000;

export function streamRoutes(db: TDatabase, hub: SseHub, poller: Poller): FastifyPluginAsync {
  return async (app) => {
    app.get('/', { onRequest: [app.requireAuth] }, async (request, reply) => {
      const userId = request.user?.id;
      if (!userId) return reply.code(401).send({ message: 'Authentication required' });

      // Opening a dashboard wakes the accounts it shows, including any that
      // were auto-paused after months of silence.
      wakeAccountsFor(db, userId);
      const accountIds = subscribedAccountIds(db, userId);

      reply.raw.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
        // Belt and braces with nginx's proxy_buffering off: without this the
        // stream is buffered and real time silently disappears.
        'x-accel-buffering': 'no',
      });
      reply.raw.write(`retry: ${RETRY_MS}\n\n`);

      const connection: ISseConnection = {
        dashboardUserId: userId,
        accountIds,
        write: (chunk) => {
          if (reply.raw.writableEnded) return false;
          reply.raw.write(chunk);
          return true;
        },
        close: () => {
          if (!reply.raw.writableEnded) reply.raw.end();
        },
      };

      if (!hub.add(connection)) {
        reply.raw.end();
        request.log.warn('SSE connection cap reached');
        return reply;
      }

      // The browser resends Last-Event-ID automatically on reconnect, so short
      // outages are replayed for free. `?since=` covers the cold-start case
      // where the client already knows its snapshot id.
      const lastEventId = Number(
        request.headers['last-event-id'] ?? (request.query as { since?: string }).since ?? 0,
      );
      if (Number.isFinite(lastEventId) && lastEventId > 0) {
        for (const event of readEventsSince(db, userId, lastEventId)) {
          connection.write(formatFrame(event));
        }
      }

      const release = poller.watch(accountIds);

      request.raw.on('close', () => {
        release();
        hub.remove(connection);
      });

      return reply;
    });
  };
}
