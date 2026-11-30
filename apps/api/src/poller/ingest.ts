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
  // Name and avatar ride along: a freshly tracked account has neither when the
  // dashboard first loads, and the card would otherwise stay blank until reload.
  return appendEvent(db, 'stats.updated', raAccountId, {
    displayName: summary.displayName,
    avatarUrl: summary.avatarUrl,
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
  const now = Date.now();

  return transaction(db, () => {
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
      now,
    );

    storeGameCatalogue(db, progress, now);
    ingestGameUnlocks(db, raAccountId, progress, now);

    return appendEvent(db, 'progress.updated', raAccountId, {
      gameId: progress.gameId,
      gameTitle: progress.gameTitle,
      gameIcon: progress.gameIcon,
      earned: progress.earned,
      total: progress.total,
      lockedAchievements: progress.lockedAchievements,
    });
  });
}

/**
 * Persists the player-independent half of a game-progress response.
 *
 * The poller already fetches this payload whenever a tracked account unlocks
 * something; it used to keep two counters and throw the rest away. Storing the
 * catalogue is what lets the per-game screen render from SQLite with no
 * outbound call — and it costs no extra request, only the rows.
 *
 * Called inside the caller's transaction so a game and its achievements never
 * land half-written.
 */
/**
 * Records unlocks that only the per-game response knows about.
 *
 * `achievements` is filled by walking time windows, so it can only ever contain
 * what happened *after* an account started being tracked. An achievement earned
 * before that is invisible to every window — and the per-game screen, which
 * joins this table, would show it locked forever while RetroAchievements says
 * otherwise.
 *
 * `GetGameInfoAndUserProgress` carries the authoritative per-achievement unlock
 * state for its game, and the poller already fetches it. Writing those rows in
 * costs no extra call and closes the gap for every game the user actually
 * looks at.
 *
 * Deliberately silent: these are **discoveries, not events**. Emitting them
 * would ring the chime and inflate the catch-up count with year-old unlocks —
 * the same reasoning that makes `isSeed` suppress events during an import.
 * `last_achievement_at` is left alone for the same reason: it drives the
 * dormancy ladder, and backfilled history is not fresh activity.
 */
export function ingestGameUnlocks(
  db: TDatabase,
  raAccountId: number,
  progress: IRaGameProgress,
  now: number = Date.now(),
): number {
  if (progress.gameId <= 0 || progress.achievements.length === 0) return 0;

  const insert = db.prepare(
    `INSERT INTO achievements
       (ra_account_id, ra_achievement_id, title, description, points, badge_name,
        game_id, game_title, game_icon, hardcore, earned_at, discovered_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (ra_account_id, ra_achievement_id, hardcore) DO NOTHING`,
  );

  let inserted = 0;

  for (const achievement of progress.achievements) {
    // One row per unlock, matching what the achievement feed produces: a
    // hardcore unlock is a single hardcore row, not a hardcore *and* a softcore
    // one. RetroAchievements sets both dates when a game is played in hardcore.
    const hardcore = achievement.earnedHardcoreAt !== null;
    const earnedAt = achievement.earnedHardcoreAt ?? achievement.earnedAt;
    if (!earnedAt) continue;

    const result = insert.run(
      raAccountId,
      achievement.achievementId,
      achievement.title,
      achievement.description,
      achievement.points,
      achievement.badgeName,
      progress.gameId,
      progress.gameTitle,
      progress.gameIcon,
      hardcore ? 1 : 0,
      earnedAt.getTime(),
      now,
    );
    inserted += result.changes > 0 ? 1 : 0;
  }

  return inserted;
}

export function storeGameCatalogue(
  db: TDatabase,
  progress: IRaGameProgress,
  now: number = Date.now(),
): void {
  if (progress.gameId <= 0) return;

  db.prepare(
    `INSERT INTO games (game_id, title, icon, console_id, console_name, num_achievements,
                        num_distinct_players_casual, num_distinct_players_hardcore, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(game_id) DO UPDATE SET
       title                         = excluded.title,
       icon                          = excluded.icon,
       console_id                    = excluded.console_id,
       console_name                  = excluded.console_name,
       num_achievements              = excluded.num_achievements,
       num_distinct_players_casual   = excluded.num_distinct_players_casual,
       num_distinct_players_hardcore = excluded.num_distinct_players_hardcore,
       updated_at                    = excluded.updated_at`,
  ).run(
    progress.gameId,
    progress.gameTitle,
    progress.gameIcon,
    progress.consoleId,
    progress.consoleName,
    progress.achievements.length,
    progress.numDistinctPlayersCasual,
    progress.numDistinctPlayersHardcore,
    now,
  );

  const upsert = db.prepare(
    `INSERT INTO game_achievements (game_id, ra_achievement_id, title, description, points,
                                    true_ratio, badge_name, type, display_order,
                                    num_awarded, num_awarded_hardcore)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(game_id, ra_achievement_id) DO UPDATE SET
       title                = excluded.title,
       description          = excluded.description,
       points               = excluded.points,
       true_ratio           = excluded.true_ratio,
       badge_name           = excluded.badge_name,
       type                 = excluded.type,
       display_order        = excluded.display_order,
       num_awarded          = excluded.num_awarded,
       num_awarded_hardcore = excluded.num_awarded_hardcore`,
  );

  for (const achievement of progress.achievements) {
    upsert.run(
      progress.gameId,
      achievement.achievementId,
      achievement.title,
      achievement.description,
      achievement.points,
      achievement.trueRatio,
      achievement.badgeName,
      achievement.type,
      achievement.displayOrder,
      achievement.numAwarded,
      achievement.numAwardedHardcore,
    );
  }
}
