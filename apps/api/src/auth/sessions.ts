import { createHash, randomBytes } from 'node:crypto';
import type { ISessionUser } from '@ra-dashboard/contracts';
import type { TDatabase } from '../db/index.ts';

// Re-exported so existing importers keep their import path; the definition now
// lives in the shared contract, alongside the schema the web app validates
// against.
export type { ISessionUser };

export const SESSION_COOKIE = 'ra_session';
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** Below this remaining lifetime, an active session is extended. */
const SLIDING_RENEWAL_THRESHOLD_MS = 24 * 60 * 60 * 1000;

export interface ISessionInfo {
  tokenHash: string;
  createdAt: number;
  lastSeenAt: number;
  expiresAt: number;
  ip: string | null;
  userAgent: string | null;
}

/**
 * Only the hash is persisted. The raw token exists solely in the cookie, so a
 * stolen database yields nothing that can be replayed as a session.
 */
function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function createSession(
  db: TDatabase,
  userId: number,
  ip: string | null,
  userAgent: string | null,
): { token: string; expiresAt: number } {
  const token = randomBytes(32).toString('base64url');
  const now = Date.now();
  const expiresAt = now + SESSION_TTL_MS;

  db.prepare(
    `INSERT INTO sessions (token_hash, dashboard_user_id, created_at, expires_at, last_seen_at, ip, user_agent)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(hashToken(token), userId, now, expiresAt, now, ip, userAgent?.slice(0, 255) ?? null);

  return { token, expiresAt };
}

/**
 * Resolves a cookie token to its user, sliding the expiry when the session is
 * close to lapsing so active users are not logged out mid-use.
 */
export function resolveSession(db: TDatabase, token: string): ISessionUser | null {
  const tokenHash = hashToken(token);
  const now = Date.now();

  const row = db
    .prepare(
      `SELECT s.expires_at        AS expiresAt,
              u.id                AS id,
              u.login             AS login,
              u.role              AS role,
              u.must_change_password AS mustChangePassword,
              u.ra_key_status     AS raKeyStatus
         FROM sessions s
         JOIN dashboard_users u ON u.id = s.dashboard_user_id
        WHERE s.token_hash = ?`,
    )
    .get(tokenHash) as
    | {
        expiresAt: number;
        id: number;
        login: string;
        role: 'admin' | 'user';
        mustChangePassword: number;
        raKeyStatus: 'missing' | 'valid' | 'invalid';
      }
    | undefined;

  if (!row) return null;

  if (row.expiresAt <= now) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
    return null;
  }

  const shouldRenew = row.expiresAt - now < SESSION_TTL_MS - SLIDING_RENEWAL_THRESHOLD_MS;
  db.prepare(
    `UPDATE sessions
        SET last_seen_at = ?${shouldRenew ? ', expires_at = ?' : ''}
      WHERE token_hash = ?`,
  ).run(...(shouldRenew ? [now, now + SESSION_TTL_MS, tokenHash] : [now, tokenHash]));

  return {
    id: row.id,
    login: row.login,
    role: row.role,
    mustChangePassword: row.mustChangePassword === 1,
    raKeyStatus: row.raKeyStatus,
  };
}

export function revokeSession(db: TDatabase, token: string): void {
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
}

export function revokeAllSessions(db: TDatabase, userId: number, exceptToken?: string): void {
  if (exceptToken) {
    db.prepare('DELETE FROM sessions WHERE dashboard_user_id = ? AND token_hash != ?').run(
      userId,
      hashToken(exceptToken),
    );
    return;
  }
  db.prepare('DELETE FROM sessions WHERE dashboard_user_id = ?').run(userId);
}

export function listSessions(db: TDatabase, userId: number): ISessionInfo[] {
  return db
    .prepare(
      `SELECT token_hash AS tokenHash, created_at AS createdAt, last_seen_at AS lastSeenAt,
              expires_at AS expiresAt, ip, user_agent AS userAgent
         FROM sessions
        WHERE dashboard_user_id = ?
        ORDER BY last_seen_at DESC`,
    )
    .all(userId) as unknown as ISessionInfo[];
}

/** True when `tokenHash` identifies the session making the current request. */
export function isCurrentSession(tokenHash: string, token: string): boolean {
  return tokenHash === hashToken(token);
}

export function purgeExpiredSessions(db: TDatabase): number {
  return Number(db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(Date.now()).changes);
}
