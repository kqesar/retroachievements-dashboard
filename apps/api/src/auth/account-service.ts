import type { TDatabase } from '../db/index.ts';
import { hashPassword, validatePasswordStrength, verifyPassword } from './password.ts';
import { revokeAllSessions } from './sessions.ts';

export type TPasswordChangeResult =
  | { ok: true }
  | { ok: false; reason: 'unknown_user' }
  | { ok: false; reason: 'wrong_password' }
  | { ok: false; reason: 'weak_password'; message: string };

/**
 * Changes a password and drops every session, the caller's included.
 *
 * Revoking the rest is the point of the operation: someone changing their
 * password after a suspected compromise expects the intruder to be kicked out.
 * The caller's own token goes too, because the cookie in use may be the very
 * thing that leaked. The route signs the caller back in with a fresh one, so
 * the tab they are using stays signed in.
 */
export async function changeUserPassword(
  db: TDatabase,
  userId: number,
  currentPassword: string,
  newPassword: string,
): Promise<TPasswordChangeResult> {
  const strengthError = validatePasswordStrength(newPassword);
  if (strengthError) return { ok: false, reason: 'weak_password', message: strengthError };

  // Re-submitting the current password would clear `must_change_password`
  // while the seeded secret stays valid, defeating the forced change.
  if (newPassword === currentPassword) {
    return {
      ok: false,
      reason: 'weak_password',
      message: 'New password must differ from the current one',
    };
  }

  const row = db
    .prepare('SELECT password_hash AS passwordHash FROM dashboard_users WHERE id = ?')
    .get(userId) as { passwordHash: string } | undefined;

  if (!row) return { ok: false, reason: 'unknown_user' };

  if (!(await verifyPassword(row.passwordHash, currentPassword))) {
    return { ok: false, reason: 'wrong_password' };
  }

  db.prepare(
    'UPDATE dashboard_users SET password_hash = ?, must_change_password = 0 WHERE id = ?',
  ).run(await hashPassword(newPassword), userId);

  revokeAllSessions(db, userId);

  return { ok: true };
}
