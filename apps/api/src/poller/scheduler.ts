import type { FastifyBaseLogger } from 'fastify';
import type { TConfig } from '../config.ts';
import { getDecryptedKey, markCredentialsInvalid } from '../credentials/service.ts';
import type { SecretBox } from '../crypto/secret-box.ts';
import type { TDatabase } from '../db/index.ts';
import type { SseHub } from '../events/hub.ts';
import { appendEvent, type IStoredEvent } from '../events/store.ts';
import { RaApiError } from '../ra/errors.ts';
import type { IRaClient, IRaCompletionEntry } from '../ra/types.ts';
import { planBackfill } from './backfill.ts';
import {
  COMPLETION_PAGE_SIZE,
  emitCompletionUpdated,
  MAX_COMPLETION_PAGES,
  shouldRefreshConsoles,
  shouldSyncCompletion,
  storeCompletion,
  storeConsoles,
} from './completion.ts';
import { ingestAchievements, ingestGameProgress, ingestStats } from './ingest.ts';
import { isStranded, selectKey } from './key-pool.ts';
import {
  listCandidateKeys,
  listPollableAccounts,
  markPolled,
  markSeeded,
  setPaused,
} from './repository.ts';
import { isDue, selectTier, shouldAutoPause } from './tiers.ts';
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
  /** Accounts whose displayed game has not been refreshed since it was opened. */
  readonly #staleOnOpen = new Set<number>();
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

  /**
   * Takes one token from a user's RetroAchievements budget, for a call made
   * outside the polling loop.
   *
   * The quota is per API key, and the poller's bucket registry is the only
   * thing that tracks it. A route that called RetroAchievements with its own
   * limiter would be a second opinion on the same budget, and the two would
   * happily overshoot it together. Returns false when the caller must back off.
   */
  tryConsumeBudget(dashboardUserId: number): boolean {
    return this.#buckets.for(`user:${dashboardUserId}`).tryConsume();
  }

  /** Marks accounts as watched; returns a release function for disconnect. */
  watch(accountIds: Iterable<number>): () => void {
    const ids = [...accountIds];
    for (const id of ids) {
      const viewers = this.#watched.get(id) ?? 0;
      this.#watched.set(id, viewers + 1);
      // First viewer: a profile just opened, and its current game may not have
      // been refreshed since the last time anyone looked. Queue exactly one
      // refresh — later viewers of the same account ride along.
      if (viewers === 0) this.#staleOnOpen.add(id);
    }

    // A fresh viewer should not wait a full tick to see current data.
    void this.#tick();

    return () => {
      for (const id of ids) {
        const count = (this.#watched.get(id) ?? 1) - 1;
        if (count <= 0) {
          this.#watched.delete(id);
          // A pending refresh that was never spent dies with the last viewer;
          // leaving it would slowly grow a set nobody reads.
          this.#staleOnOpen.delete(id);
        } else this.#watched.set(id, count);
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

        await this.#pollAccount(account, tier, isWatched);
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
    isWatched: boolean,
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
      /*
       * The achievement feed is the one thing that must run whether or not
       * anyone is looking: it is *history*, and a window that closes
       * unobserved is lost for good. That is the catch-up promise.
       *
       * Everything below it is a *snapshot of current state* — game progress,
       * the achievement catalogue, points and rank, the library standing.
       * Skipping a snapshot loses nothing; the next fetch returns the truth
       * anyway. So it is only paid for when someone is actually on the
       * dashboard, which is what `isWatched` means.
       */
      await this.#walkWindows(account, plan.windows, { apiKey, bucketId, isSeed, isWatched });

      if (plan.truncated) {
        log.warn(
          { account: account.username },
          'backfill hit the chunk ceiling; will continue next tick',
        );
      }

      // `isWatched` alone: a watched account is always in the `live` tier, so a
      // tier test here would be a condition that can never be false.
      if (isWatched) {
        if (this.#buckets.for(bucketId).tryConsume()) {
          const summary = await raClient.getUserSummary(account.username, apiKey);
          const event = ingestStats(db, account.id, summary);
          if (event) this.#emit(event);
        }

        await this.#refreshOnOpen(account, apiKey, bucketId);
        await this.#syncLibrary(account, apiKey, bucketId);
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
      isWatched: boolean;
    },
  ): Promise<void> {
    const { db, raClient } = this.#deps;
    const { apiKey, bucketId, isSeed, isWatched } = context;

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

      // Only while someone is on the dashboard: nobody is waiting on a gauge
      // that no browser is rendering.
      if (inserted.length > 0 && isWatched) {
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

  /**
   * Walks the account's library and stores its per-console standing.
   *
   * Skipped on almost every poll: `shouldSyncCompletion` requires either a
   * never-synced account, or a new achievement *and* a cooled-down interval. A
   * 2 000-game library then costs four calls every six hours — and nothing at
   * all while the player is idle.
   */
  async #syncLibrary(
    account: { id: number; username: string; lastAchievementAt: number | null },
    apiKey: string,
    bucketId: string,
  ): Promise<void> {
    const { db, raClient, config, log } = this.#deps;

    const synced = db
      .prepare('SELECT completion_synced_at AS syncedAt FROM ra_accounts WHERE id = ?')
      .get(account.id) as { syncedAt: number | null } | undefined;

    const candidate = {
      id: account.id,
      lastAchievementAt: account.lastAchievementAt,
      completionSyncedAt: synced?.syncedAt ?? null,
    };
    if (!shouldSyncCompletion(candidate, config.completionRefreshHours)) return;

    // The console list is global reference data, so any valid key serves. It is
    // refreshed here because this is the only place that needs it.
    if (shouldRefreshConsoles(db, config.consolesRefreshDays)) {
      if (!this.#buckets.for(bucketId).tryConsume()) return;
      storeConsoles(db, await raClient.getConsoles(apiKey));
    }

    const entries: IRaCompletionEntry[] = [];
    let completedWalk = false;

    for (let page = 0; page < MAX_COMPLETION_PAGES; page += 1) {
      if (!this.#buckets.for(bucketId).tryConsume()) break;

      const result = await raClient.getUserCompletionProgress(
        account.username,
        apiKey,
        page * COMPLETION_PAGE_SIZE,
        COMPLETION_PAGE_SIZE,
      );
      entries.push(...result.entries);

      if (entries.length >= result.total || result.entries.length === 0) {
        completedWalk = true;
        break;
      }
    }

    if (entries.length === 0) return;

    // A truncated walk still stores what it saw, but must not stamp the account
    // as synced — otherwise the missing tail would never be fetched.
    storeCompletion(db, account.id, entries, completedWalk);
    this.#emit(emitCompletionUpdated(db, account.id));

    if (!completedWalk) {
      log.warn(
        { account: account.username },
        'library walk hit the page ceiling; resumes next poll',
      );
    }
  }

  /**
   * Refreshes the game a profile actually displays, once per opening.
   *
   * Without this, gating game refreshes on `isWatched` would be a regression:
   * `#refreshTouchedGames` only fires when a *new* achievement lands, so a
   * dashboard opened after a quiet spell would show whatever gauge was last
   * written — possibly weeks old. One call on open closes that, and the flag
   * makes it exactly one however many browsers connect.
   */
  async #refreshOnOpen(
    account: { id: number; username: string },
    apiKey: string,
    bucketId: string,
  ): Promise<void> {
    if (!this.#staleOnOpen.has(account.id)) return;

    const row = this.#deps.db
      .prepare(
        `SELECT game_id AS gameId FROM achievements
          WHERE ra_account_id = ? ORDER BY earned_at DESC LIMIT 1`,
      )
      .get(account.id) as { gameId: number } | undefined;

    // Clear regardless: a player with no achievement has no game to refresh,
    // and retrying every tick would be a slow spin on an empty account.
    this.#staleOnOpen.delete(account.id);
    if (!row || row.gameId <= 0) return;

    if (!this.#buckets.for(bucketId).tryConsume()) {
      // Budget spent — put it back so the next tick tries again.
      this.#staleOnOpen.add(account.id);
      return;
    }

    const progress = await this.#deps.raClient.getGameProgress(
      account.username,
      apiKey,
      row.gameId,
    );
    this.#emit(ingestGameProgress(this.#deps.db, account.id, progress));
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
