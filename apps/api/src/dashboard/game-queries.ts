import type { TDatabase } from '../db/index.ts';
import type { TRaAchievementType } from '../ra/types.ts';

/**
 * Read side of the per-game screen.
 *
 * The catalogue (`games`, `game_achievements`) is player-independent and shared
 * by everyone; the unlock state comes from `achievements`, which is per account.
 * Joining the two here is what lets the screen render with no outbound call.
 */

export interface IGameSummary {
  gameId: number;
  title: string;
  icon: string | null;
  consoleId: number | null;
  consoleName: string | null;
  numAchievements: number;
  numDistinctPlayersCasual: number;
  numDistinctPlayersHardcore: number;
  updatedAt: number;
}

export interface IGameAchievementRow {
  achievementId: number;
  title: string;
  description: string;
  points: number;
  trueRatio: number;
  badgeName: string | null;
  type: TRaAchievementType;
  displayOrder: number;
  numAwarded: number;
  numAwardedHardcore: number;
  /** Softcore unlock timestamp, or null. */
  earnedAt: number | null;
  earnedHardcoreAt: number | null;
}

export interface IGamePlayer {
  accountId: number;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
}

export function getGameSummary(db: TDatabase, gameId: number): IGameSummary | null {
  const row = db
    .prepare(
      `SELECT game_id AS gameId, title, icon, console_id AS consoleId,
              console_name AS consoleName, num_achievements AS numAchievements,
              num_distinct_players_casual   AS numDistinctPlayersCasual,
              num_distinct_players_hardcore AS numDistinctPlayersHardcore,
              updated_at AS updatedAt
         FROM games WHERE game_id = ?`,
    )
    .get(gameId) as IGameSummary | undefined;

  return row ?? null;
}

/**
 * The account, but only if `dashboardUserId` actually follows it.
 *
 * Returning null for an unfollowed account is the authorisation check: the
 * route turns it into a 404 rather than a 403, so probing account ids reveals
 * nothing about which of them exist.
 */
export function getSubscribedPlayer(
  db: TDatabase,
  dashboardUserId: number,
  accountId: number,
): IGamePlayer | null {
  const row = db
    .prepare(
      `SELECT a.id AS accountId, a.username, a.display_name AS displayName,
              a.avatar_url AS avatarUrl
         FROM subscriptions s
         JOIN ra_accounts a ON a.id = s.ra_account_id
        WHERE s.dashboard_user_id = ? AND s.ra_account_id = ?`,
    )
    .get(dashboardUserId, accountId) as IGamePlayer | undefined;

  return row ?? null;
}

/**
 * The game's full catalogue with this account's unlock state.
 *
 * Hardcore and softcore unlocks are separate rows in `achievements` — that is
 * the UNIQUE key — so they are folded back into two columns here rather than
 * returned as duplicate entries. Ordering is RetroAchievements' own
 * `display_order`, which the client then freezes: re-sorting on an unlock is
 * what would move the reader's viewport.
 */
export function listGameAchievements(
  db: TDatabase,
  gameId: number,
  accountId: number,
): IGameAchievementRow[] {
  return db
    .prepare(
      `SELECT ga.ra_achievement_id AS achievementId, ga.title, ga.description, ga.points,
              ga.true_ratio AS trueRatio, ga.badge_name AS badgeName, ga.type,
              ga.display_order AS displayOrder, ga.num_awarded AS numAwarded,
              ga.num_awarded_hardcore AS numAwardedHardcore,
              MAX(CASE WHEN ua.hardcore = 0 THEN ua.earned_at END) AS earnedAt,
              MAX(CASE WHEN ua.hardcore = 1 THEN ua.earned_at END) AS earnedHardcoreAt
         FROM game_achievements ga
         LEFT JOIN achievements ua
                ON ua.ra_account_id     = ?
               AND ua.game_id           = ga.game_id
               AND ua.ra_achievement_id = ga.ra_achievement_id
        WHERE ga.game_id = ?
        GROUP BY ga.ra_achievement_id
        ORDER BY ga.display_order ASC, ga.ra_achievement_id ASC`,
    )
    .all(accountId, gameId) as unknown as IGameAchievementRow[];
}

/** True when the catalogue is missing or older than the configured TTL. */
export function isCatalogueStale(
  summary: IGameSummary | null,
  ttlHours: number,
  now: number = Date.now(),
): boolean {
  if (!summary || summary.numAchievements === 0) return true;
  return now - summary.updatedAt >= ttlHours * 60 * 60 * 1000;
}
