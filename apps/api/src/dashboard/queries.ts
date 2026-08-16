import type { TDatabase } from '../db/index.ts';

export interface IPlayerCard {
  accountId: number;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  isPrimary: boolean;
  pausedAt: number | null;
  pollTier: string;
  pointsHardcore: number;
  pointsSoftcore: number;
  retroPoints: number;
  rank: number | null;
  totalRanked: number | null;
  lastAchievementAt: number | null;
}

export interface IAchievementRow {
  id: number;
  accountId: number;
  username: string;
  achievementId: number;
  title: string;
  description: string;
  points: number;
  badgeName: string | null;
  gameId: number;
  gameTitle: string;
  gameIcon: string | null;
  hardcore: boolean;
  earnedAt: number;
}

export function listPlayerCards(db: TDatabase, dashboardUserId: number): IPlayerCard[] {
  return db
    .prepare(
      `SELECT a.id AS accountId, a.username, a.display_name AS displayName,
              a.avatar_url AS avatarUrl, s.is_primary AS isPrimary,
              a.paused_at AS pausedAt, a.poll_tier AS pollTier,
              a.last_achievement_at AS lastAchievementAt,
              COALESCE(st.points_hardcore, 0) AS pointsHardcore,
              COALESCE(st.points_softcore, 0) AS pointsSoftcore,
              COALESCE(st.retro_points, 0)    AS retroPoints,
              st.rank, st.total_ranked AS totalRanked
         FROM subscriptions s
         JOIN ra_accounts a ON a.id = s.ra_account_id
         LEFT JOIN ra_stats st ON st.ra_account_id = a.id
        WHERE s.dashboard_user_id = ?
        ORDER BY s.is_primary DESC, s.sort_order ASC, a.username COLLATE NOCASE ASC`,
    )
    .all(dashboardUserId)
    .map((row) => {
      const record = row as Record<string, unknown>;
      return { ...record, isPrimary: record.isPrimary === 1 } as unknown as IPlayerCard;
    });
}

/**
 * Recent achievements across every account the user follows.
 *
 * Uses the `achievements(earned_at DESC)` index; `beforeId` gives cursor
 * pagination, which stays cheap however deep the history grows.
 */
export function listAchievements(
  db: TDatabase,
  dashboardUserId: number,
  options: { limit?: number; beforeId?: number; accountId?: number; sinceEventId?: number } = {},
): IAchievementRow[] {
  const limit = Math.min(options.limit ?? 50, 200);
  const conditions: string[] = ['s.dashboard_user_id = ?'];
  const params: Array<number> = [dashboardUserId];

  if (options.accountId) {
    conditions.push('a.ra_account_id = ?');
    params.push(options.accountId);
  }
  if (options.beforeId) {
    conditions.push('a.id < ?');
    params.push(options.beforeId);
  }

  params.push(limit);

  return db
    .prepare(
      `SELECT a.id, a.ra_account_id AS accountId, acc.username,
              a.ra_achievement_id AS achievementId, a.title, a.description, a.points,
              a.badge_name AS badgeName, a.game_id AS gameId, a.game_title AS gameTitle,
              a.game_icon AS gameIcon, a.hardcore, a.earned_at AS earnedAt
         FROM achievements a
         JOIN subscriptions s ON s.ra_account_id = a.ra_account_id
         JOIN ra_accounts acc ON acc.id = a.ra_account_id
        WHERE ${conditions.join(' AND ')}
        ORDER BY a.earned_at DESC, a.id DESC
        LIMIT ?`,
    )
    .all(...params)
    .map((row) => {
      const record = row as Record<string, unknown>;
      return { ...record, hardcore: record.hardcore === 1 } as unknown as IAchievementRow;
    });
}

/**
 * Achievements discovered after the user's read marker — the detailed
 * "missed since your last visit" list.
 */
export function listMissedAchievements(
  db: TDatabase,
  dashboardUserId: number,
  limit = 200,
): IAchievementRow[] {
  return db
    .prepare(
      `SELECT a.id, a.ra_account_id AS accountId, acc.username,
              a.ra_achievement_id AS achievementId, a.title, a.description, a.points,
              a.badge_name AS badgeName, a.game_id AS gameId, a.game_title AS gameTitle,
              a.game_icon AS gameIcon, a.hardcore, a.earned_at AS earnedAt
         FROM achievements a
         JOIN subscriptions s ON s.ra_account_id = a.ra_account_id
         JOIN ra_accounts acc ON acc.id = a.ra_account_id
        WHERE s.dashboard_user_id = ?
          AND EXISTS (
            SELECT 1 FROM events e
             WHERE e.type = 'achievement.unlocked'
               AND e.ra_account_id = a.ra_account_id
               AND e.id > COALESCE((SELECT last_seen_event_id FROM read_markers WHERE dashboard_user_id = ?), 0)
               AND json_extract(e.payload_json, '$.achievementId') = a.ra_achievement_id
               -- achievements are keyed by (account, achievement, hardcore), so
               -- matching on the id alone listed the softcore and hardcore rows
               -- for a single unlock. SQLite maps JSON true/false to 1/0, which
               -- lines up with the integer column.
               AND json_extract(e.payload_json, '$.hardcore') = a.hardcore
          )
        ORDER BY a.earned_at DESC
        LIMIT ?`,
    )
    .all(dashboardUserId, dashboardUserId, limit)
    .map((row) => {
      const record = row as Record<string, unknown>;
      return { ...record, hardcore: record.hardcore === 1 } as unknown as IAchievementRow;
    });
}

export interface IGameProgressRow {
  accountId: number;
  gameId: number;
  gameTitle: string;
  gameIcon: string | null;
  earned: number;
  total: number;
  updatedAt: number;
}

export function listGameProgress(db: TDatabase, dashboardUserId: number): IGameProgressRow[] {
  return db
    .prepare(
      `SELECT g.ra_account_id AS accountId, g.game_id AS gameId, g.game_title AS gameTitle,
              g.game_icon AS gameIcon, g.earned, g.total, g.updated_at AS updatedAt
         FROM game_progress g
         JOIN subscriptions s ON s.ra_account_id = g.ra_account_id
        WHERE s.dashboard_user_id = ?
        ORDER BY g.updated_at DESC`,
    )
    .all(dashboardUserId) as unknown as IGameProgressRow[];
}
