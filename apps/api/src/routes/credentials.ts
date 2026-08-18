import { type ICredentialsStatus, setCredentialsBodySchema } from '@ra-dashboard/contracts';
import type { FastifyPluginAsync } from 'fastify';
import { getCredentialsStatus, revokeCredentials, setCredentials } from '../credentials/service.ts';
import type { SecretBox } from '../crypto/secret-box.ts';
import type { TDatabase } from '../db/index.ts';
import type { IRaClient } from '../ra/types.ts';

export function credentialsRoutes(
  db: TDatabase,
  box: SecretBox,
  raClient: IRaClient,
): FastifyPluginAsync {
  return async (app) => {
    app.addHook('onRequest', app.requireAuth);

    app.get(
      '/',
      async (request): Promise<ICredentialsStatus> =>
        getCredentialsStatus(db, request.user?.id ?? 0),
    );

    app.put(
      '/',
      // Each attempt costs an outbound RetroAchievements call, so it is capped.
      { config: { rateLimit: { max: 10, timeWindow: '15 minutes' } } },
      async (request, reply) => {
        const parsed = setCredentialsBodySchema.safeParse(request.body);
        if (!parsed.success) {
          return reply.code(400).send({ message: 'Invalid RetroAchievements credentials format' });
        }

        const userId = request.user?.id;
        if (!userId) return reply.code(401).send({ message: 'Authentication required' });

        const result = await setCredentials(
          db,
          box,
          raClient,
          userId,
          parsed.data.raUsername,
          parsed.data.apiKey,
        );

        if (result.ok) {
          request.log.info({ userId, raUsername: parsed.data.raUsername }, 'RA credentials stored');
          return result.status satisfies ICredentialsStatus;
        }

        if (result.reason === 'rejected') {
          return reply.code(400).send({ message: 'RetroAchievements rejected this pair' });
        }
        return reply.code(503).send({ message: 'RetroAchievements is unreachable' });
      },
    );

    app.delete('/', async (request, reply) => {
      const userId = request.user?.id;
      if (!userId) return reply.code(401).send({ message: 'Authentication required' });

      revokeCredentials(db, userId);
      request.log.info({ userId }, 'RA credentials revoked');
      return reply.code(204).send();
    });
  };
}
