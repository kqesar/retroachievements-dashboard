import type { TDatabase } from '../db/index.ts';

/**
 * Per-console library standing.
 *
 * **The semantics that make the numbers readable**: `highest_award_kind` is a
 * single *highest* award, ranked mastered > completed > beaten-hardcore >
 * beaten-softcore. A mastered game therefore counts as mastered and **not**
 * also as beaten. Any UI showing these must say so, or a player reads the
 * beaten column as broken.
 *
 * The two modes map onto disjoint award kinds:
 *
 * | Mode     | Mastered  | Beaten            | In progress                       |
 * |----------|-----------|-------------------|-----------------------------------|
 * | Hardcore | mastered  | beaten-hardcore   | hardcore unlocks, no hardcore award |
 * | Softcore | completed | beaten-softcore   | unlocks, no award at all          |
 */

export interface IConsoleStanding {
  consoleId: number;
  consoleName: string;
  iconUrl: string | null;
  masteredHardcore: number;
  beatenHardcore: number;
  inProgressHardcore: number;
  masteredSoftcore: number;
  beatenSoftcore: number;
  inProgressSoftcore: number;
  games: number;
}

export interface IAccountStanding {
  rows: IConsoleStanding[];
  syncedAt: number | null;
}

/**
 * `consoles` is a LEFT JOIN on purpose: the icon is decoration, and a console
 * missing from the reference list must still be counted under the name
 * `account_completion` already carries.
 */
export function listConsoleStanding(db: TDatabase, raAccountId: number): IConsoleStanding[] {
  return db
    .prepare(
      `SELECT ac.console_id AS consoleId,
              ac.console_name AS consoleName,
              c.icon_url AS iconUrl,
              SUM(CASE WHEN ac.highest_award_kind = 'mastered'        THEN 1 ELSE 0 END) AS masteredHardcore,
              SUM(CASE WHEN ac.highest_award_kind = 'beaten-hardcore' THEN 1 ELSE 0 END) AS beatenHardcore,
              SUM(CASE WHEN ac.highest_award_kind IS NULL
                        AND ac.num_awarded_hardcore > 0               THEN 1 ELSE 0 END) AS inProgressHardcore,
              SUM(CASE WHEN ac.highest_award_kind = 'completed'       THEN 1 ELSE 0 END) AS masteredSoftcore,
              SUM(CASE WHEN ac.highest_award_kind = 'beaten-softcore' THEN 1 ELSE 0 END) AS beatenSoftcore,
              SUM(CASE WHEN ac.highest_award_kind IS NULL
                        AND ac.num_awarded > 0                        THEN 1 ELSE 0 END) AS inProgressSoftcore,
              COUNT(*) AS games
         FROM account_completion ac
         LEFT JOIN consoles c ON c.console_id = ac.console_id
        WHERE ac.ra_account_id = ?
        GROUP BY ac.console_id, ac.console_name, c.icon_url
        ORDER BY games DESC, ac.console_name COLLATE NOCASE ASC`,
    )
    .all(raAccountId) as unknown as IConsoleStanding[];
}

export function getAccountStanding(db: TDatabase, raAccountId: number): IAccountStanding {
  const account = db
    .prepare('SELECT completion_synced_at AS syncedAt FROM ra_accounts WHERE id = ?')
    .get(raAccountId) as { syncedAt: number | null } | undefined;

  return { rows: listConsoleStanding(db, raAccountId), syncedAt: account?.syncedAt ?? null };
}

export interface IStandingSummary {
  accountId: number;
  mastered: number;
  beaten: number;
  inProgress: number;
}

/**
 * One line per followed account, for the collapsed summary on a player card.
 *
 * Folded across both modes here — the card has room for three figures, not six;
 * `/library` is where the hardcore/softcore split lives.
 */
export function listStandingSummaries(db: TDatabase, dashboardUserId: number): IStandingSummary[] {
  return db
    .prepare(
      `SELECT ac.ra_account_id AS accountId,
              SUM(CASE WHEN ac.highest_award_kind IN ('mastered', 'completed')              THEN 1 ELSE 0 END) AS mastered,
              SUM(CASE WHEN ac.highest_award_kind IN ('beaten-hardcore', 'beaten-softcore') THEN 1 ELSE 0 END) AS beaten,
              SUM(CASE WHEN ac.highest_award_kind IS NULL AND ac.num_awarded > 0            THEN 1 ELSE 0 END) AS inProgress
         FROM account_completion ac
         JOIN subscriptions s ON s.ra_account_id = ac.ra_account_id
        WHERE s.dashboard_user_id = ?
        GROUP BY ac.ra_account_id`,
    )
    .all(dashboardUserId) as unknown as IStandingSummary[];
}
