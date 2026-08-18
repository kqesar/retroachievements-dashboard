import {
  addSubscriptionBodySchema,
  type IAddSubscriptionResult,
  type ISubscription,
} from '@ra-dashboard/contracts';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { getDecryptedKey } from '../credentials/service.ts';
import type { SecretBox } from '../crypto/secret-box.ts';
import { type TDatabase, transaction } from '../db/index.ts';
import type { SseHub } from '../events/hub.ts';
import { appendEvent } from '../events/store.ts';
import { subscribedAccountIds } from '../poller/repository.ts';
import type { IRaClient } from '../ra/types.ts';

/** SQLite has no boolean: `is_primary` comes back as 0 or 1. */
interface ISubscriptionRow {
  accountId: number;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  isPrimary: number;
  pausedAt: number | null;
}

export function subscriptionRoutes(
  db: TDatabase,
  box: SecretBox,
  raClient: IRaClient,
  hub: SseHub,
): FastifyPluginAsync {
  return async (app) => {
    app.addHook('onRequest', app.requireAuth);

    app.get('/', async (request): Promise<ISubscription[]> => {
      const rows = db
        .prepare(
          `SELECT a.id AS accountId, a.username, a.display_name AS displayName,
                  a.avatar_url AS avatarUrl, s.is_primary AS isPrimary,
                  a.paused_at AS pausedAt
             FROM subscriptions s JOIN ra_accounts a ON a.id = s.ra_account_id
            WHERE s.dashboard_user_id = ?
            ORDER BY s.is_primary DESC, a.username COLLATE NOCASE ASC`,
        )
        .all(request.user?.id ?? 0) as unknown as ISubscriptionRow[];

      // Listed field by field: the previous spread carried whatever the query
      // happened to select, so the response shape tracked the SQL rather than
      // the contract.
      return rows.map((row) => ({
        accountId: row.accountId,
        username: row.username,
        displayName: row.displayName,
        avatarUrl: row.avatarUrl,
        isPrimary: row.isPrimary === 1,
        pausedAt: row.pausedAt,
      }));
    });

    app.post(
      '/',
      { config: { rateLimit: { max: 20, timeWindow: '15 minutes' } } },
      async (request, reply) => {
        const parsed = addSubscriptionBodySchema.safeParse(request.body);
        if (!parsed.success) return reply.code(400).send({ message: 'Invalid username' });

        const userId = request.user?.id;
        if (!userId) return reply.code(401).send({ message: 'Authentication required' });

        // Validated with the caller's own key — there is no system key.
        const apiKey = getDecryptedKey(db, box, userId);
        if (!apiKey) return reply.code(409).send({ message: 'Set your RA credentials first' });

        let exists: boolean;
        try {
          exists = await raClient.verifyCredentials(parsed.data.raUsername, apiKey);
        } catch {
          return reply.code(503).send({ message: 'RetroAchievements is unreachable' });
        }
        if (!exists) return reply.code(404).send({ message: 'Unknown RetroAchievements user' });

        const accountId = transaction(db, () => {
          const now = Date.now();
          db.prepare(
            `INSERT INTO ra_accounts (username, display_name, created_at)
             VALUES (?, ?, ?) ON CONFLICT(username) DO NOTHING`,
          ).run(parsed.data.raUsername, parsed.data.raUsername, now);

          const account = db
            .prepare('SELECT id FROM ra_accounts WHERE username = ?')
            .get(parsed.data.raUsername) as { id: number };

          db.prepare(
            `INSERT INTO subscriptions (dashboard_user_id, ra_account_id, is_primary, sort_order, created_at)
             VALUES (?, ?, 0, 0, ?) ON CONFLICT DO NOTHING`,
          ).run(userId, account.id, now);

          // Un-pause: someone just expressed interest in this account.
          db.prepare('UPDATE ra_accounts SET paused_at = NULL WHERE id = ?').run(account.id);
          return account.id;
        });

        hub.updateSubscriptions(userId, subscribedAccountIds(db, userId));
        hub.broadcast(
          appendEvent(db, 'account.added', accountId, { username: parsed.data.raUsername }),
        );
        request.log.info({ userId, raUsername: parsed.data.raUsername }, 'subscription added');

        const created: IAddSubscriptionResult = {
          accountId,
          username: parsed.data.raUsername,
        };
        return created;
      },
    );

    app.delete('/:accountId', async (request, reply) => {
      const userId = request.user?.id;
      if (!userId) return reply.code(401).send({ message: 'Authentication required' });

      const params = z
        .object({ accountId: z.coerce.number().int().positive() })
        .safeParse(request.params);
      if (!params.success) return reply.code(400).send({ message: 'Invalid account' });

      const row = db
        .prepare(
          'SELECT is_primary AS isPrimary FROM subscriptions WHERE dashboard_user_id = ? AND ra_account_id = ?',
        )
        .get(userId, params.data.accountId) as { isPrimary: number } | undefined;

      if (!row) return reply.code(404).send({ message: 'Not subscribed' });
      if (row.isPrimary === 1) {
        return reply.code(409).send({ message: 'Cannot unfollow your own account' });
      }

      db.prepare('DELETE FROM subscriptions WHERE dashboard_user_id = ? AND ra_account_id = ?').run(
        userId,
        params.data.accountId,
      );

      hub.updateSubscriptions(userId, subscribedAccountIds(db, userId));
      request.log.info({ userId, accountId: params.data.accountId }, 'subscription removed');

      // History is kept: re-subscribing later is then instant, and the storage
      // cost is negligible.
      return reply.code(204).send();
    });
  };
}
