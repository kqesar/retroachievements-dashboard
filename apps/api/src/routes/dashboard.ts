import {
  acknowledgeBodySchema,
  historyQuerySchema,
  type IAccountStanding,
  type IAchievement,
  type IAcknowledge,
  type ICatchUp,
  type ISnapshot,
} from '@ra-dashboard/contracts';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { getAccountStanding, listStandingSummaries } from '../dashboard/completion-queries.ts';
import {
  listAchievements,
  listGameProgress,
  listMissedAchievements,
  listPlayerCards,
} from '../dashboard/queries.ts';
import type { TDatabase } from '../db/index.ts';
import {
  countUnread,
  getReadMarker,
  isEventVisibleTo,
  latestEventId,
  setReadMarker,
} from '../events/store.ts';

export function dashboardRoutes(db: TDatabase): FastifyPluginAsync {
  return async (app) => {
    app.addHook('onRequest', app.requireAuth);

    /**
     * Cold start payload. It carries `latestEventId` so the client can open the
     * stream with `?since=` and never miss an event that lands between the
     * snapshot query and the subscription.
     */
    app.get('/snapshot', async (request): Promise<ISnapshot> => {
      const userId = request.user?.id ?? 0;

      return {
        players: listPlayerCards(db, userId),
        recentAchievements: listAchievements(db, userId, { limit: 30 }),
        gameProgress: listGameProgress(db, userId),
        // Folded into the snapshot so a player card needs no second request for
        // its collapsed library line.
        standing: listStandingSummaries(db, userId),
        latestEventId: latestEventId(db),
        readMarker: getReadMarker(db, userId),
        unreadCount: countUnread(db, userId),
      };
    });

    /**
     * Per-console library standing for one followed account.
     *
     * Reads only local rows — the walk that fills them is the poller's job, on
     * its own cadence. `syncedAt` is null until the first walk completes, which
     * the UI shows as "not imported yet" rather than as an empty library.
     */
    app.get('/completion', async (request, reply) => {
      const userId = request.user?.id ?? 0;

      const parsed = z
        .object({ accountId: z.coerce.number().int().positive() })
        .safeParse(request.query);
      if (!parsed.success) return reply.code(400).send({ message: 'Invalid account id' });

      // Same rule as everywhere else: an account the caller does not follow is
      // indistinguishable from one that does not exist.
      const follows = db
        .prepare(
          'SELECT 1 AS ok FROM subscriptions WHERE dashboard_user_id = ? AND ra_account_id = ?',
        )
        .get(userId, parsed.data.accountId) as { ok: number } | undefined;
      if (!follows) return reply.code(404).send({ message: 'Unknown account' });

      return getAccountStanding(db, parsed.data.accountId) satisfies IAccountStanding;
    });

    app.get('/history', async (request, reply) => {
      const parsed = historyQuerySchema.safeParse(request.query);
      if (!parsed.success) return reply.code(400).send({ message: 'Invalid query' });

      return listAchievements(db, request.user?.id ?? 0, parsed.data) satisfies IAchievement[];
    });

    /** The detailed "missed since your last visit" list. */
    app.get('/catch-up', async (request): Promise<ICatchUp> => {
      const userId = request.user?.id ?? 0;
      return {
        achievements: listMissedAchievements(db, userId),
        unreadCount: countUnread(db, userId),
        latestEventId: latestEventId(db),
      };
    });

    /**
     * Moves the read marker forward, never back.
     *
     * With `upToEventId` the cursor stops at that event, which must exist and sit
     * in the caller's feed; without it, everything so far is acknowledged. The
     * marker is a `MAX`, so a lower id is a no-op and two tabs racing converge on
     * the same value in either order.
     */
    app.post('/catch-up/ack', async (request, reply) => {
      const userId = request.user?.id;
      if (!userId) return reply.code(401).send({ message: 'Authentication required' });

      const body = acknowledgeBodySchema.safeParse(request.body ?? {});
      if (!body.success) return reply.code(400).send({ message: 'Invalid request' });

      const { upToEventId } = body.data;
      if (upToEventId !== undefined && !isEventVisibleTo(db, userId, upToEventId)) {
        // Foreign and nonexistent ids answer alike, so ids cannot be probed.
        return reply.code(404).send({ message: 'Unknown event' });
      }

      setReadMarker(db, userId, upToEventId ?? latestEventId(db));

      const acknowledged: IAcknowledge = { unreadCount: countUnread(db, userId) };
      return acknowledged;
    });
  };
}
