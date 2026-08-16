import type { TDatabase } from '../db/index.ts';
import type { ICandidateKey } from './key-pool.ts';
import type { TPollTier } from './tiers.ts';

export interface IPollableAccount {
  id: number;
  username: string;
  lastPolledAt: number | null;
  lastAchievementAt: number | null;
  pollTier: TPollTier;
  pausedAt: number | null;
  seededAt: number | null;
}

/** Accounts with at least one subscriber; unfollowed ones cost nothing. */
export function listPollableAccounts(db: TDatabase): IPollableAccount[] {
  return db
    .prepare(
      `SELECT a.id, a.username, a.last_polled_at AS lastPolledAt,
              a.last_achievement_at AS lastAchievementAt, a.poll_tier AS pollTier,
              a.paused_at AS pausedAt, a.seeded_at AS seededAt
         FROM ra_accounts a
        WHERE EXISTS (SELECT 1 FROM subscriptions s WHERE s.ra_account_id = a.id)
        ORDER BY a.last_polled_at IS NOT NULL, a.last_polled_at ASC`,
    )
    .all() as unknown as IPollableAccount[];
}

export function listCandidateKeys(db: TDatabase, raAccountId: number): ICandidateKey[] {
  return db
    .prepare(
      `SELECT u.id AS dashboardUserId,
              s.is_primary AS isOwner,
              CASE WHEN u.ra_api_key_enc IS NULL THEN 'missing' ELSE u.ra_key_status END AS status
         FROM subscriptions s
         JOIN dashboard_users u ON u.id = s.dashboard_user_id
        WHERE s.ra_account_id = ?
        ORDER BY u.id ASC`,
    )
    .all(raAccountId)
    .map((row) => {
      const record = row as { dashboardUserId: number; isOwner: number; status: string };
      return {
        dashboardUserId: record.dashboardUserId,
        isOwner: record.isOwner === 1,
        status: record.status as ICandidateKey['status'],
      };
    });
}

export function markPolled(db: TDatabase, raAccountId: number, tier: TPollTier): void {
  db.prepare('UPDATE ra_accounts SET last_polled_at = ?, poll_tier = ? WHERE id = ?').run(
    Date.now(),
    tier,
    raAccountId,
  );
}

export function markSeeded(db: TDatabase, raAccountId: number): void {
  db.prepare('UPDATE ra_accounts SET seeded_at = ? WHERE id = ?').run(Date.now(), raAccountId);
}

export function setPaused(db: TDatabase, raAccountId: number, paused: boolean): void {
  db.prepare('UPDATE ra_accounts SET paused_at = ? WHERE id = ?').run(
    paused ? Date.now() : null,
    raAccountId,
  );
}

/**
 * Wakes every account a user follows.
 *
 * Called when a dashboard connects: an account paused for months becomes
 * pollable again the instant someone looks at it, and the gap is then closed by
 * the chunked backfill.
 */
export function wakeAccountsFor(db: TDatabase, dashboardUserId: number): number[] {
  const ids = db
    .prepare('SELECT ra_account_id AS id FROM subscriptions WHERE dashboard_user_id = ?')
    .all(dashboardUserId)
    .map((row) => (row as { id: number }).id);

  if (ids.length > 0) {
    const placeholders = ids.map(() => '?').join(',');
    db.prepare(`UPDATE ra_accounts SET paused_at = NULL WHERE id IN (${placeholders})`).run(...ids);
  }

  return ids;
}

export function subscribedAccountIds(db: TDatabase, dashboardUserId: number): Set<number> {
  const rows = db
    .prepare('SELECT ra_account_id AS id FROM subscriptions WHERE dashboard_user_id = ?')
    .all(dashboardUserId);
  return new Set(rows.map((row) => (row as { id: number }).id));
}
