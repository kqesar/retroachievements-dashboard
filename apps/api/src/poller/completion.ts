import { type TDatabase, transaction } from '../db/index.ts';
import { appendEvent, type IStoredEvent } from '../events/store.ts';
import type { IRaCompletionEntry, IRaConsole } from '../ra/types.ts';

/**
 * Library standing: how many games an account has beaten or mastered, per
 * console.
 *
 * This is the one figure the dashboard cannot derive from what it already
 * stores. "Beaten" is an award RetroAchievements computes from a set's
 * progression and win-condition achievements — not a ratio of counters — so
 * `API_GetUserCompletionProgress` is genuinely required.
 *
 * It is also the most expensive call in the application: it walks a player's
 * whole library. Everything here exists to keep that rare.
 */

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** Upstream ceiling. Asking for more silently returns this many. */
export const COMPLETION_PAGE_SIZE = 500;
/**
 * Pages per sync. A 2 000-game library costs four calls; anything larger
 * resumes on a later tick rather than making one poll into a burst
 * RetroAchievements would throttle — the same guard as MAX_GAMES_PER_POLL.
 */
export const MAX_COMPLETION_PAGES = 4;

export interface ICompletionCandidate {
  id: number;
  lastAchievementAt: number | null;
  completionSyncedAt: number | null;
}

/**
 * Whether an account's library standing is worth re-reading.
 *
 * Never synced wins outright. After that it takes **both** a new achievement
 * since the last sync and a cooled-down interval: without the first condition a
 * dormant account would be re-walked forever for an answer that cannot have
 * changed.
 */
export function shouldSyncCompletion(
  candidate: ICompletionCandidate,
  refreshHours: number,
  now: number = Date.now(),
): boolean {
  if (candidate.completionSyncedAt === null) return true;
  if (now - candidate.completionSyncedAt < refreshHours * HOUR_MS) return false;

  return (
    candidate.lastAchievementAt !== null &&
    candidate.lastAchievementAt > candidate.completionSyncedAt
  );
}

/** True when the console reference list is missing or older than the TTL. */
export function shouldRefreshConsoles(
  db: TDatabase,
  refreshDays: number,
  now: number = Date.now(),
): boolean {
  const row = db
    .prepare('SELECT COALESCE(MAX(updated_at), 0) AS updatedAt FROM consoles')
    .get() as {
    updatedAt: number;
  };
  return row.updatedAt === 0 || now - row.updatedAt >= refreshDays * DAY_MS;
}

export function storeConsoles(db: TDatabase, consoles: readonly IRaConsole[]): void {
  if (consoles.length === 0) return;

  const now = Date.now();
  const upsert = db.prepare(
    `INSERT INTO consoles (console_id, name, icon_url, is_game_system, active, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(console_id) DO UPDATE SET
       name           = excluded.name,
       icon_url       = excluded.icon_url,
       is_game_system = excluded.is_game_system,
       active         = excluded.active,
       updated_at     = excluded.updated_at`,
  );

  transaction(db, () => {
    for (const console of consoles) {
      upsert.run(
        console.consoleId,
        console.name,
        console.iconUrl,
        console.isGameSystem ? 1 : 0,
        console.active ? 1 : 0,
        now,
      );
    }
  });
}

/**
 * Replaces an account's library standing.
 *
 * A full replace rather than an upsert: a game can *leave* the list (a set is
 * retired, or the player's only unlock in it is revoked), and an upsert-only
 * sync would keep counting it forever. `completedWalk` guards that — a
 * truncated walk must not delete the games it never saw.
 */
export function storeCompletion(
  db: TDatabase,
  raAccountId: number,
  entries: readonly IRaCompletionEntry[],
  completedWalk: boolean,
): void {
  const now = Date.now();

  transaction(db, () => {
    if (completedWalk) {
      const seen = entries.map((entry) => entry.gameId);
      const placeholders = seen.map(() => '?').join(',');
      db.prepare(
        seen.length > 0
          ? `DELETE FROM account_completion
              WHERE ra_account_id = ? AND game_id NOT IN (${placeholders})`
          : 'DELETE FROM account_completion WHERE ra_account_id = ?',
      ).run(raAccountId, ...seen);
    }

    const upsert = db.prepare(
      `INSERT INTO account_completion
         (ra_account_id, game_id, title, icon, console_id, console_name, max_possible,
          num_awarded, num_awarded_hardcore, highest_award_kind, highest_award_date,
          most_recent_award_date, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(ra_account_id, game_id) DO UPDATE SET
         title                  = excluded.title,
         icon                   = excluded.icon,
         console_id             = excluded.console_id,
         console_name           = excluded.console_name,
         max_possible           = excluded.max_possible,
         num_awarded            = excluded.num_awarded,
         num_awarded_hardcore   = excluded.num_awarded_hardcore,
         highest_award_kind     = excluded.highest_award_kind,
         highest_award_date     = excluded.highest_award_date,
         most_recent_award_date = excluded.most_recent_award_date,
         updated_at             = excluded.updated_at`,
    );

    for (const entry of entries) {
      upsert.run(
        raAccountId,
        entry.gameId,
        entry.title,
        entry.icon,
        entry.consoleId,
        entry.consoleName,
        entry.maxPossible,
        entry.numAwarded,
        entry.numAwardedHardcore,
        entry.highestAwardKind,
        entry.highestAwardDate?.getTime() ?? null,
        entry.mostRecentAwardDate?.getTime() ?? null,
        now,
      );
    }

    if (completedWalk) {
      db.prepare('UPDATE ra_accounts SET completion_synced_at = ? WHERE id = ?').run(
        now,
        raAccountId,
      );
    }
  });
}

export function emitCompletionUpdated(db: TDatabase, raAccountId: number): IStoredEvent {
  return appendEvent(db, 'completion.updated', raAccountId, { raAccountId });
}
