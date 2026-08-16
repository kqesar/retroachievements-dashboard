import { type TDatabase, transaction } from '../db/index.ts';
import { appendEvent, type IStoredEvent } from '../events/store.ts';
import type { IRaAchievement, IRaGameProgress, IRaUserSummary } from '../ra/types.ts';

export interface IIngestResult {
  inserted: IRaAchievement[];
  events: IStoredEvent[];
}

/**
 * Persists achievements idempotently and emits one event per genuinely new row.
 *
 * `ON CONFLICT DO NOTHING` against the UNIQUE index is what lets polling
 * windows overlap freely: re-fetching the same period is a no-op, which in turn
 * is why the backfill can afford a safety overlap and why a replayed chunk
 * never duplicates anything.
 *
 * `isSeed` suppresses events entirely — importing a newly tracked account's
 * recent history must not fire dozens of "just unlocked!" notifications.
 */
export function ingestAchievements(
  db: TDatabase,
  raAccountId: number,
  achievements: readonly IRaAchievement[],
  isSeed: boolean,
): IIngestResult {
  if (achievements.length === 0) return { inserted: [], events: [] };

  const now = Date.now();
  const insert = db.prepare(
    `INSERT INTO achievements
       (ra_account_id, ra_achievement_id, title, description, points, badge_name,
        game_id, game_title, game_icon, hardcore, earned_at, discovered_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (ra_account_id, ra_achievement_id, hardcore) DO NOTHING`,
  );

  return transaction(db, () => {
    const inserted: IRaAchievement[] = [];

    // Oldest first so event ids follow chronological order.
    const ordered = [...achievements].sort((a, b) => a.earnedAt.getTime() - b.earnedAt.getTime());

    for (const achievement of ordered) {
      const result = insert.run(
        raAccountId,
        achievement.achievementId,
        achievement.title,
        achievement.description,
        achievement.points,
        achievement.badgeName,
        achievement.gameId,
        achievement.gameTitle,
        achievement.gameIcon,
        achievement.hardcore ? 1 : 0,
        achievement.earnedAt.getTime(),
        now,
      );
      if (result.changes > 0) inserted.push(achievement);
    }

    if (inserted.length > 0) {
      const latest = inserted.reduce((max, a) => Math.max(max, a.earnedAt.getTime()), 0);
      db.prepare(
        'UPDATE ra_accounts SET last_achievement_at = MAX(COALESCE(last_achievement_at, 0), ?) WHERE id = ?',
      ).run(latest, raAccountId);
    }

    const events = isSeed
      ? []
      : inserted.map((achievement) =>
          appendEvent(db, 'achievement.unlocked', raAccountId, {
            achievementId: achievement.achievementId,
            title: achievement.title,
            description: achievement.description,
            points: achievement.points,
            badgeName: achievement.badgeName,
            gameId: achievement.gameId,
            gameTitle: achievement.gameTitle,
            gameIcon: achievement.gameIcon,
            hardcore: achievement.hardcore,
            earnedAt: achievement.earnedAt.getTime(),
          }),
        );

    return { inserted, events };
  });
}

/** Stores stats, emitting an event only when a displayed figure actually moved. */
export function ingestStats(
  db: TDatabase,
  raAccountId: number,
  summary: IRaUserSummary,
): IStoredEvent | null {
  const previous = db
    .prepare(
      `SELECT points_hardcore AS pointsHardcore, points_softcore AS pointsSoftcore,
              retro_points AS retroPoints, rank
         FROM ra_stats WHERE ra_account_id = ?`,
    )
    .get(raAccountId) as
    | { pointsHardcore: number; pointsSoftcore: number; retroPoints: number; rank: number | null }
    | undefined;

  const changed =
    !previous ||
    previous.pointsHardcore !== summary.pointsHardcore ||
    previous.pointsSoftcore !== summary.pointsSoftcore ||
    previous.retroPoints !== summary.retroPoints ||
    previous.rank !== summary.rank;

  db.prepare(
    `INSERT INTO ra_stats (ra_account_id, points_hardcore, points_softcore, retro_points,
                           rank, total_ranked, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(ra_account_id) DO UPDATE SET
       points_hardcore = excluded.points_hardcore,
       points_softcore = excluded.points_softcore,
       retro_points    = excluded.retro_points,
       rank            = excluded.rank,
       total_ranked    = excluded.total_ranked,
       updated_at      = excluded.updated_at`,
  ).run(
    raAccountId,
    summary.pointsHardcore,
    summary.pointsSoftcore,
    summary.retroPoints,
    summary.rank,
    summary.totalRanked,
    Date.now(),
  );

  db.prepare('UPDATE ra_accounts SET display_name = ?, avatar_url = ? WHERE id = ?').run(
    summary.displayName,
    summary.avatarUrl,
    raAccountId,
  );

  if (!changed) return null;
  return appendEvent(db, 'stats.updated', raAccountId, {
    pointsHardcore: summary.pointsHardcore,
    pointsSoftcore: summary.pointsSoftcore,
    retroPoints: summary.retroPoints,
    rank: summary.rank,
    totalRanked: summary.totalRanked,
  });
}

export function ingestGameProgress(
  db: TDatabase,
  raAccountId: number,
  progress: IRaGameProgress,
): IStoredEvent {
  db.prepare(
    `INSERT INTO game_progress (ra_account_id, game_id, game_title, game_icon, earned, total, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(ra_account_id, game_id) DO UPDATE SET
       game_title = excluded.game_title,
       game_icon  = excluded.game_icon,
       earned     = excluded.earned,
       total      = excluded.total,
       updated_at = excluded.updated_at`,
  ).run(
    raAccountId,
    progress.gameId,
    progress.gameTitle,
    progress.gameIcon,
    progress.earned,
    progress.total,
    Date.now(),
  );

  return appendEvent(db, 'progress.updated', raAccountId, {
    gameId: progress.gameId,
    gameTitle: progress.gameTitle,
    gameIcon: progress.gameIcon,
    earned: progress.earned,
    total: progress.total,
    lockedAchievements: progress.lockedAchievements,
  });
}
