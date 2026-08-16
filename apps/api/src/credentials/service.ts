import { maskApiKey, raKeyContext, type SecretBox } from '../crypto/secret-box.ts';
import { type TDatabase, transaction } from '../db/index.ts';
import type { IRaClient } from '../ra/types.ts';

export type TKeyStatus = 'missing' | 'valid' | 'invalid';

export interface ICredentialsStatus {
  raUsername: string | null;
  maskedKey: string | null;
  status: TKeyStatus;
  checkedAt: number | null;
}

export type TSetCredentialsResult =
  | { ok: true; status: ICredentialsStatus }
  | { ok: false; reason: 'rejected' }
  | { ok: false; reason: 'unreachable' };

/**
 * Stores a user's RetroAchievements credentials after proving they work.
 *
 * The pair is validated with the key that was just submitted — which is why the
 * application needs no system-wide RA key at all. See docs/security.md.
 */
export async function setCredentials(
  db: TDatabase,
  box: SecretBox,
  raClient: IRaClient,
  userId: number,
  raUsername: string,
  apiKey: string,
): Promise<TSetCredentialsResult> {
  let valid: boolean;
  try {
    valid = await raClient.verifyCredentials(raUsername, apiKey);
  } catch {
    // Any thrown error means we could not *confirm* the pair. Reporting that as
    // "unreachable" rather than "rejected" matters: a network blip must never
    // tell the user their key is wrong. `verifyCredentials` already converts a
    // genuine key rejection into `false` instead of throwing.
    return { ok: false, reason: 'unreachable' };
  }

  if (!valid) return { ok: false, reason: 'rejected' };

  const now = Date.now();
  const encrypted = box.encrypt(apiKey, raKeyContext(userId));

  transaction(db, () => {
    db.prepare(
      `UPDATE dashboard_users
          SET ra_username = ?, ra_api_key_enc = ?, ra_key_status = 'valid', ra_key_checked_at = ?
        WHERE id = ?`,
    ).run(raUsername, encrypted, now, userId);

    linkPrimaryAccount(db, userId, raUsername, now);
  });

  return {
    ok: true,
    status: { raUsername, maskedKey: maskApiKey(apiKey), status: 'valid', checkedAt: now },
  };
}

/**
 * Ensures the user's own RA account is tracked and marked as their primary.
 *
 * A given RA username exists once globally no matter how many people follow it,
 * so the poller only ever queries it once.
 */
function linkPrimaryAccount(db: TDatabase, userId: number, raUsername: string, now: number): void {
  db.prepare(
    `INSERT INTO ra_accounts (username, display_name, created_at)
     VALUES (?, ?, ?)
     ON CONFLICT(username) DO NOTHING`,
  ).run(raUsername, raUsername, now);

  const account = db.prepare('SELECT id FROM ra_accounts WHERE username = ?').get(raUsername) as {
    id: number;
  };

  // A user has at most one primary; re-running onboarding with a new username
  // demotes the previous one rather than leaving two.
  db.prepare('UPDATE subscriptions SET is_primary = 0 WHERE dashboard_user_id = ?').run(userId);

  db.prepare(
    `INSERT INTO subscriptions (dashboard_user_id, ra_account_id, is_primary, sort_order, created_at)
     VALUES (?, ?, 1, 0, ?)
     ON CONFLICT(dashboard_user_id, ra_account_id) DO UPDATE SET is_primary = 1`,
  ).run(userId, account.id, now);
}

export function getCredentialsStatus(db: TDatabase, userId: number): ICredentialsStatus {
  const row = db
    .prepare(
      `SELECT ra_username AS raUsername, ra_api_key_enc AS encrypted,
              ra_key_status AS status, ra_key_checked_at AS checkedAt
         FROM dashboard_users WHERE id = ?`,
    )
    .get(userId) as
    | {
        raUsername: string | null;
        encrypted: string | null;
        status: TKeyStatus;
        checkedAt: number | null;
      }
    | undefined;

  if (!row) return { raUsername: null, maskedKey: null, status: 'missing', checkedAt: null };

  return {
    raUsername: row.raUsername,
    // The mask is derived from the envelope length, never by decrypting: the
    // plaintext key has no reason to exist in memory for a status read.
    maskedKey: row.encrypted ? '••••••••' : null,
    status: row.status,
    checkedAt: row.checkedAt,
  };
}

/** Decrypts a stored key for the poller. Returns null when absent or unusable. */
export function getDecryptedKey(db: TDatabase, box: SecretBox, userId: number): string | null {
  const row = db
    .prepare('SELECT ra_api_key_enc AS encrypted FROM dashboard_users WHERE id = ?')
    .get(userId) as { encrypted: string | null } | undefined;

  if (!row?.encrypted) return null;
  return box.decrypt(row.encrypted, raKeyContext(userId));
}

export function revokeCredentials(db: TDatabase, userId: number): void {
  db.prepare(
    `UPDATE dashboard_users
        SET ra_api_key_enc = NULL, ra_key_status = 'missing', ra_key_checked_at = NULL
      WHERE id = ?`,
  ).run(userId);
}

/**
 * Flags a key as rejected by RetroAchievements. Called by the poller so the
 * owner sees which key needs renewing instead of silently losing updates.
 */
export function markCredentialsInvalid(db: TDatabase, userId: number): void {
  db.prepare(
    "UPDATE dashboard_users SET ra_key_status = 'invalid', ra_key_checked_at = ? WHERE id = ?",
  ).run(Date.now(), userId);
}
