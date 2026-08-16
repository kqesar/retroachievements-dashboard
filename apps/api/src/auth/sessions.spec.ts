import { beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type TDatabase } from '../db/index.ts';
import {
  createSession,
  isCurrentSession,
  listSessions,
  purgeExpiredSessions,
  resolveSession,
  revokeAllSessions,
  revokeSession,
  SESSION_TTL_MS,
} from './sessions.ts';

let db: TDatabase;
let userId: number;

function insertUser(login: string): number {
  db.prepare(
    `INSERT INTO dashboard_users (login, password_hash, role, created_at)
     VALUES (?, 'x', 'user', ?)`,
  ).run(login, Date.now());
  return Number(
    (db.prepare('SELECT id FROM dashboard_users WHERE login = ?').get(login) as { id: number }).id,
  );
}

beforeEach(() => {
  db = openDatabase(':memory:');
  userId = insertUser('player');
});

describe('createSession', () => {
  it('returns a high-entropy token that is never stored verbatim', () => {
    const { token } = createSession(db, userId, '10.0.0.1', 'vitest');

    expect(token.length).toBeGreaterThanOrEqual(43);
    const stored = db.prepare('SELECT token_hash AS h FROM sessions').get() as { h: string };
    expect(stored.h).not.toBe(token);
    expect(stored.h).toMatch(/^[a-f0-9]{64}$/);
  });

  it('sets the expiry one TTL ahead', () => {
    const { expiresAt } = createSession(db, userId, null, null);
    expect(expiresAt - Date.now()).toBeGreaterThan(SESSION_TTL_MS - 5_000);
  });
});

describe('resolveSession', () => {
  it('resolves a valid token to its user', () => {
    const { token } = createSession(db, userId, null, null);
    expect(resolveSession(db, token)).toMatchObject({ id: userId, login: 'player', role: 'user' });
  });

  it('rejects an unknown token', () => {
    expect(resolveSession(db, 'not-a-real-token')).toBeNull();
  });

  it('rejects and deletes an expired session', () => {
    const { token } = createSession(db, userId, null, null);
    db.prepare('UPDATE sessions SET expires_at = ?').run(Date.now() - 1);

    expect(resolveSession(db, token)).toBeNull();
    const { count } = db.prepare('SELECT COUNT(*) AS count FROM sessions').get() as {
      count: number;
    };
    expect(count).toBe(0);
  });

  it('slides the expiry once the session nears its end', () => {
    const { token } = createSession(db, userId, null, null);
    const nearlyExpired = Date.now() + 60_000;
    db.prepare('UPDATE sessions SET expires_at = ?').run(nearlyExpired);

    resolveSession(db, token);

    const { expiresAt } = db.prepare('SELECT expires_at AS expiresAt FROM sessions').get() as {
      expiresAt: number;
    };
    expect(expiresAt).toBeGreaterThan(nearlyExpired);
  });

  it('does not slide a freshly created session', () => {
    const { token, expiresAt } = createSession(db, userId, null, null);
    resolveSession(db, token);

    const row = db.prepare('SELECT expires_at AS e FROM sessions').get() as { e: number };
    expect(row.e).toBe(expiresAt);
  });
});

describe('revocation', () => {
  it('revokes a single session', () => {
    const { token } = createSession(db, userId, null, null);
    revokeSession(db, token);
    expect(resolveSession(db, token)).toBeNull();
  });

  it('revokes every session of a user', () => {
    const a = createSession(db, userId, null, null);
    const b = createSession(db, userId, null, null);

    revokeAllSessions(db, userId);

    expect(resolveSession(db, a.token)).toBeNull();
    expect(resolveSession(db, b.token)).toBeNull();
  });

  it('keeps the caller signed in when revoking the others', () => {
    const keep = createSession(db, userId, null, null);
    const drop = createSession(db, userId, null, null);

    revokeAllSessions(db, userId, keep.token);

    expect(resolveSession(db, keep.token)).not.toBeNull();
    expect(resolveSession(db, drop.token)).toBeNull();
  });

  it('never touches another user’s sessions', () => {
    const otherId = insertUser('other');
    const mine = createSession(db, userId, null, null);
    const theirs = createSession(db, otherId, null, null);

    revokeAllSessions(db, userId);

    expect(resolveSession(db, mine.token)).toBeNull();
    expect(resolveSession(db, theirs.token)).not.toBeNull();
  });

  it('drops sessions when the owning user is deleted', () => {
    const { token } = createSession(db, userId, null, null);
    db.prepare('DELETE FROM dashboard_users WHERE id = ?').run(userId);
    expect(resolveSession(db, token)).toBeNull();
  });
});

describe('listSessions', () => {
  it('records the originating IP and user agent', () => {
    createSession(db, userId, '203.0.113.7', 'Firefox');
    const [session] = listSessions(db, userId);
    expect(session).toMatchObject({ ip: '203.0.113.7', userAgent: 'Firefox' });
  });

  it('identifies which entry is the current session', () => {
    const { token } = createSession(db, userId, null, null);
    createSession(db, userId, null, null);

    const flagged = listSessions(db, userId).filter((s) => isCurrentSession(s.tokenHash, token));
    expect(flagged).toHaveLength(1);
  });

  it('truncates an over-long user agent instead of rejecting it', () => {
    createSession(db, userId, null, 'x'.repeat(1000));
    const [session] = listSessions(db, userId);
    expect(session?.userAgent).toHaveLength(255);
  });
});

describe('purgeExpiredSessions', () => {
  it('removes only the lapsed sessions', () => {
    createSession(db, userId, null, null);
    const stale = createSession(db, userId, null, null);
    db.prepare(
      'UPDATE sessions SET expires_at = ? WHERE token_hash IN (SELECT token_hash FROM sessions LIMIT 1)',
    ).run(Date.now() - 1);

    expect(purgeExpiredSessions(db)).toBe(1);
    expect(listSessions(db, userId)).toHaveLength(1);
    expect(stale.token).toBeTruthy();
  });
});
