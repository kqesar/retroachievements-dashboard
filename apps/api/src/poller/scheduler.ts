import type { FastifyBaseLogger } from 'fastify';
import type { TConfig } from '../config.ts';
import { getDecryptedKey, markCredentialsInvalid } from '../credentials/service.ts';
import type { SecretBox } from '../crypto/secret-box.ts';
import type { TDatabase } from '../db/index.ts';
import type { SseHub } from '../events/hub.ts';
import { appendEvent, type IStoredEvent } from '../events/store.ts';
import { RaApiError } from '../ra/errors.ts';
import type { IRaClient } from '../ra/types.ts';
import { planBackfill } from './backfill.ts';
import { ingestAchievements, ingestGameProgress, ingestStats } from './ingest.ts';
import { isStranded, selectKey } from './key-pool.ts';
import {
  listCandidateKeys,
  listPollableAccounts,
  markPolled,
  markSeeded,
  setPaused,
} from './repository.ts';
import { isDue, selectTier, shouldAutoPause, shouldFetchSecondaryData } from './tiers.ts';
import { BucketRegistry } from './token-bucket.ts';

/** How often the loop wakes to look for due accounts, not how often it polls. */
const TICK_MS = 5_000;
/** Ceiling on progress lookups triggered by a single poll. */
const MAX_GAMES_PER_POLL = 4;

export interface ISchedulerDeps {
  db: TDatabase;
  box: SecretBox;
  raClient: IRaClient;
  hub: SseHub;
  config: TConfig;
  log: FastifyBaseLogger;
}

/**
 * The background poller.
 *
 * It runs independently of any browser, which is what makes the catch-up
 * promise real: achievements are captured and persisted whether or not anyone
 * is connected. Connected dashboards only change the *cadence*, by promoting
 * their accounts to the `live` tier.
 */
export class Poller {
  readonly #deps: ISchedulerDeps;
  readonly #buckets = new BucketRegistry();
  /** Accounts currently displayed by at least one open dashboard. */
  readonly #watched = new Map<number, number>();
  #rotation = 0;
  #timer: NodeJS.Timeout | null = null;
  #running = false;

  constructor(deps: ISchedulerDeps) {
    this.#deps = deps;
  }

  start(): void {
    if (this.#timer) return;
    this.#deps.log.info('poller started');
    this.#timer = setInterval(() => {
      void this.#tick();
    }, TICK_MS);
    this.#timer.unref();
    void this.#tick();
  }

  stop(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
  }

  /** Marks accounts as watched; returns a release function for disconnect. */
  watch(accountIds: Iterable<number>): () => void {
    const ids = [...accountIds];
    for (const id of ids) this.#watched.set(id, (this.#watched.get(id) ?? 0) + 1);

    // A fresh viewer should not wait a full tick to see current data.
    void this.#tick();

    return () => {
      for (const id of ids) {
        const count = (this.#watched.get(id) ?? 1) - 1;
        if (count <= 0) this.#watched.delete(id);
        else this.#watched.set(id, count);
      }
    };
  }

  async #tick(): Promise<void> {
    // Single-threaded by design on 1 vCore: overlapping ticks would duplicate
    // outbound calls for no benefit.
    if (this.#running) return;
    this.#running = true;

    try {
      const now = Date.now();
      for (const account of listPollableAccounts(this.#deps.db)) {
        const isWatched = this.#watched.has(account.id);
        const tierInput = { lastAchievementAt: account.lastAchievementAt, isWatched, now };

        if (shouldAutoPause(tierInput, this.#deps.config.autoPauseDays)) {
          if (account.pausedAt === null) {
            setPaused(this.#deps.db, account.id, true);
            this.#deps.log.info(
              { account: account.username },
              'account auto-paused after inactivity',
            );
          }
          continue;
        }

        if (account.pausedAt !== null && !isWatched) continue;

        const tier = selectTier(tierInput);
        if (!isDue(account.lastPolledAt, tier, now)) continue;

        await this.#pollAccount(account, tier);
      }
    } catch (error) {
      this.#deps.log.error({ err: error }, 'poller tick failed');
    } finally {
      this.#running = false;
    }
  }

  async #pollAccount(
    account: {
      id: number;
      username: string;
      lastAchievementAt: number | null;
      seededAt: number | null;
    },
    tier: ReturnType<typeof selectTier>,
  ): Promise<void> {
    const { db, raClient, config, log } = this.#deps;

    const resolved = this.#resolveKey(account, tier);
    if (!resolved) return;
    const { apiKey, bucketId, dashboardUserId } = resolved;

    const plan = planBackfill(account.lastAchievementAt, Date.now(), config);
    // A never-seeded account imports history silently; everything after that is
    // real-time and worth notifying about.
    const isSeed = plan.isSeed || account.seededAt === null;

    try {
      await this.#walkWindows(account, plan.windows, { apiKey, bucketId, isSeed, tier });

      if (plan.truncated) {
        log.warn(
          { account: account.username },
          'backfill hit the chunk ceiling; will continue next tick',
        );
      }

      if (shouldFetchSecondaryData(tier) && this.#buckets.for(bucketId).tryConsume()) {
        const summary = await raClient.getUserSummary(account.username, apiKey);
        const event = ingestStats(db, account.id, summary);
        if (event) this.#emit(event);
      }

      if (isSeed) markSeeded(db, account.id);
      markPolled(db, account.id, tier);
    } catch (error) {
      this.#handleFailure(error, account, dashboardUserId, tier);
    }
  }

  /** Fetches and ingests each planned window, stopping when the budget runs out. */
  async #walkWindows(
    account: { id: number; username: string },
    windows: readonly { from: Date; to: Date }[],
    context: {
      apiKey: string;
      bucketId: string;
      isSeed: boolean;
      tier: ReturnType<typeof selectTier>;
    },
  ): Promise<void> {
    const { db, raClient } = this.#deps;
    const { apiKey, bucketId, isSeed, tier } = context;

    for (const window of windows) {
      if (!this.#buckets.for(bucketId).tryConsume()) break;

      const achievements = await raClient.getAchievementsEarnedBetween(
        account.username,
        apiKey,
        window.from,
        window.to,
      );

      const { inserted, events } = ingestAchievements(db, account.id, achievements, isSeed);
      for (const event of events) this.#emit(event);

      if (inserted.length > 0 && shouldFetchSecondaryData(tier)) {
        await this.#refreshTouchedGames(account, apiKey, inserted, bucketId);
      }
    }
  }

  /**
   * Picks whose key polls this account and takes a token for it.
   *
   * Returns null when the account cannot be polled right now — no valid key,
   * budget exhausted, or an envelope that no longer decrypts.
   */
  #resolveKey(
    account: { id: number; username: string },
    tier: ReturnType<typeof selectTier>,
  ): { apiKey: string; bucketId: string; dashboardUserId: number } | null {
    const { db, box, log } = this.#deps;

    const candidates = listCandidateKeys(db, account.id);
    const selected = selectKey(candidates, this.#rotation++);

    if (!selected) {
      if (isStranded(candidates)) {
        this.#emit(
          appendEvent(db, 'credentials.invalid', account.id, { username: account.username }),
        );
        log.warn({ account: account.username }, 'no usable API key left for account');
      }
      markPolled(db, account.id, tier);
      return null;
    }

    const bucketId = `user:${selected.dashboardUserId}`;
    if (!this.#buckets.for(bucketId).tryConsume()) return null;

    const apiKey = getDecryptedKey(db, box, selected.dashboardUserId);
    if (!apiKey) {
      markCredentialsInvalid(db, selected.dashboardUserId);
      return null;
    }

    return { apiKey, bucketId, dashboardUserId: selected.dashboardUserId };
  }

  async #refreshTouchedGames(
    account: { id: number; username: string },
    apiKey: string,
    inserted: ReadonlyArray<{ gameId: number }>,
    bucketId: string,
  ): Promise<void> {
    // Seeding an active player can touch dozens of games at once. Capping the
    // fan-out keeps one poll from turning into a burst RetroAchievements would
    // throttle; the rest are picked up on later ticks.
    const gameIds = [...new Set(inserted.map((a) => a.gameId))]
      .filter((id) => id > 0)
      .slice(0, MAX_GAMES_PER_POLL);

    for (const gameId of gameIds) {
      if (!this.#buckets.for(bucketId).tryConsume()) return;
      const progress = await this.#deps.raClient.getGameProgress(account.username, apiKey, gameId);
      this.#emit(ingestGameProgress(this.#deps.db, account.id, progress));
    }
  }

  #handleFailure(
    error: unknown,
    account: { id: number; username: string },
    dashboardUserId: number,
    tier: ReturnType<typeof selectTier>,
  ): void {
    const { db, log } = this.#deps;

    if (error instanceof RaApiError && error.invalidatesCredentials) {
      // Only an outright rejection downgrades a key. A network blip must never
      // flag everybody's credentials as broken.
      markCredentialsInvalid(db, dashboardUserId);
      this.#emit(
        appendEvent(db, 'credentials.invalid', account.id, { username: account.username }),
      );
      log.warn({ account: account.username, dashboardUserId }, 'API key rejected');
    } else {
      log.warn({ account: account.username, err: error }, 'poll failed; will retry');
    }

    // Still record the attempt so a failing account does not spin every tick.
    markPolled(db, account.id, tier);
  }

  #emit(event: IStoredEvent): void {
    this.#deps.hub.broadcast(event);
  }
}
