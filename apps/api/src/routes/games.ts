import type { IGameDetail } from '@ra-dashboard/contracts';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { TConfig } from '../config.ts';
import { getDecryptedKey } from '../credentials/service.ts';
import type { SecretBox } from '../crypto/secret-box.ts';
import {
  getGameSummary,
  getSubscribedPlayer,
  isCatalogueStale,
  listGameAchievements,
} from '../dashboard/game-queries.ts';
import { type TDatabase, transaction } from '../db/index.ts';
import { ingestGameUnlocks, storeGameCatalogue } from '../poller/ingest.ts';
import type { Poller } from '../poller/scheduler.ts';
import type { IRaClient } from '../ra/types.ts';

/**
 * Path segments and query strings are user-controlled, and TypeScript checks
 * neither at runtime — `Number(request.params.gameId)` would happily yield NaN
 * and reach the database. Parsing here is the only thing that makes the typed
 * handler below true.
 */
const paramsSchema = z.object({
  gameId: z.coerce.number().int().positive(),
});

const querySchema = z.object({
  accountId: z.coerce.number().int().positive(),
});

export function gameRoutes(
  db: TDatabase,
  box: SecretBox,
  raClient: IRaClient,
  poller: Poller,
  config: TConfig,
): FastifyPluginAsync {
  return async (app) => {
    app.addHook('onRequest', app.requireAuth);

    /**
     * A game's full achievement list for one tracked account.
     *
     * Read-through cache: served from SQLite when the catalogue is fresh, which
     * costs no RetroAchievements call and no key decryption. On a miss it is
     * fetched once with the caller's own key and persisted, so the second
     * visitor of the same game pays nothing.
     */
    app.get('/:gameId', async (request, reply) => {
      const userId = request.user?.id;
      if (!userId) return reply.code(401).send({ message: 'Authentication required' });

      const params = paramsSchema.safeParse(request.params);
      const query = querySchema.safeParse(request.query);
      if (!params.success || !query.success) {
        return reply.code(400).send({ message: 'Invalid game or account id' });
      }

      const { gameId } = params.data;
      const { accountId } = query.data;

      // Doubles as the authorisation check: an account the caller does not
      // follow is indistinguishable from one that does not exist.
      const player = getSubscribedPlayer(db, userId, accountId);
      if (!player) return reply.code(404).send({ message: 'Unknown game or account' });

      const { summary, stale } = await resolveCatalogue(request.log, {
        db,
        box,
        raClient,
        poller,
        config,
        userId,
        accountId,
        username: player.username,
        gameId,
      });

      // Nothing stored and the refresh could not run: there is genuinely
      // nothing to show, which is a different answer from an empty game.
      if (!summary) return reply.code(404).send({ message: 'Unknown game or account' });

      const detail: IGameDetail = {
        game: summary,
        player,
        achievements: listGameAchievements(db, gameId, accountId),
        // Lets the client say "showing cached data" instead of pretending the
        // list is current when RetroAchievements could not be reached.
        stale,
      };
      return detail;
    });
  };
}

interface IRefreshDeps {
  db: TDatabase;
  accountId: number;
  box: SecretBox;
  raClient: IRaClient;
  poller: Poller;
  userId: number;
  username: string;
  gameId: number;
}

type TResolveDeps = IRefreshDeps & { config: TConfig };

/**
 * Returns the catalogue to serve, refreshing it first when it is missing or
 * past its TTL.
 *
 * `stale` stays true when the refresh could not happen, which is the honest
 * answer: the rows are real, they are simply older than the TTL promises.
 */
async function resolveCatalogue(
  log: { warn: (object: object, message: string) => void },
  deps: TResolveDeps,
): Promise<{ summary: ReturnType<typeof getGameSummary>; stale: boolean }> {
  const { db, config, gameId } = deps;

  const cached = getGameSummary(db, gameId);
  if (!isCatalogueStale(cached, config.gameCatalogueTtlHours)) {
    return { summary: cached, stale: false };
  }

  const refreshed = await refreshCatalogue(log, deps);
  return refreshed
    ? { summary: getGameSummary(db, gameId), stale: false }
    : { summary: cached, stale: true };
}

/**
 * Fetches a catalogue from RetroAchievements and stores it.
 *
 * Returns false rather than throwing whenever the refresh cannot happen — no
 * key, no budget left, upstream unreachable. The caller then serves whatever is
 * cached: a stale list beats an error page, and the flag tells the user which
 * one they are looking at.
 */
async function refreshCatalogue(
  log: { warn: (object: object, message: string) => void },
  deps: IRefreshDeps,
): Promise<boolean> {
  const { db, box, raClient, poller, userId, accountId, username, gameId } = deps;

  // Same bucket the poller draws from, so this path cannot overshoot the quota
  // the polling loop is already budgeting for.
  if (!poller.tryConsumeBudget(userId)) return false;

  const apiKey = getDecryptedKey(db, box, userId);
  if (!apiKey) return false;

  try {
    const progress = await raClient.getGameProgress(username, apiKey, gameId);
    if (progress.achievements.length === 0) return false;

    transaction(db, () => {
      storeGameCatalogue(db, progress);
      // Same response, second half: unlocks predating the tracking window exist
      // nowhere else, and without this the screen shows them locked forever.
      ingestGameUnlocks(db, accountId, progress);
    });
    return true;
  } catch (error) {
    log.warn({ gameId, err: error }, 'game catalogue refresh failed; serving cache');
    return false;
  }
}
