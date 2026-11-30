import { beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type TDatabase } from '../db/index.ts';
import { changeUserPassword } from './account-service.ts';
import { hashPassword, verifyPassword } from './password.ts';
import { createSession, resolveSession } from './sessions.ts';

const ORIGINAL = 'original-long-password';
const REPLACEMENT = 'replacement-long-password';

let db: TDatabase;
let userId: number;

beforeEach(async () => {
  db = openDatabase(':memory:');
  db.prepare(
    `INSERT INTO dashboard_users (login, password_hash, role, must_change_password, created_at)
     VALUES ('player', ?, 'user', 1, ?)`,
  ).run(await hashPassword(ORIGINAL), Date.now());
  userId = (
    db.prepare("SELECT id FROM dashboard_users WHERE login = 'player'").get() as {
      id: number;
    }
  ).id;
});

describe('changeUserPassword', () => {
  it('replaces the stored hash on success', async () => {
    const result = await changeUserPassword(db, userId, ORIGINAL, REPLACEMENT);
    expect(result.ok).toBe(true);

    const { passwordHash } = db
      .prepare('SELECT password_hash AS passwordHash FROM dashboard_users WHERE id = ?')
      .get(userId) as { passwordHash: string };

    await expect(verifyPassword(passwordHash, REPLACEMENT)).resolves.toBe(true);
    await expect(verifyPassword(passwordHash, ORIGINAL)).resolves.toBe(false);
  });

  it('clears the forced-change flag', async () => {
    await changeUserPassword(db, userId, ORIGINAL, REPLACEMENT);
    const { flag } = db
      .prepare('SELECT must_change_password AS flag FROM dashboard_users WHERE id = ?')
      .get(userId) as { flag: number };
    expect(flag).toBe(0);
  });

  it('rejects a wrong current password without touching the hash', async () => {
    const before = db
      .prepare('SELECT password_hash AS h FROM dashboard_users WHERE id = ?')
      .get(userId) as { h: string };

    const result = await changeUserPassword(db, userId, 'not-the-password', REPLACEMENT);
    expect(result).toEqual({ ok: false, reason: 'wrong_password' });

    const after = db
      .prepare('SELECT password_hash AS h FROM dashboard_users WHERE id = ?')
      .get(userId) as { h: string };
    expect(after.h).toBe(before.h);
  });

  it('rejects a password below the minimum length', async () => {
    const result = await changeUserPassword(db, userId, ORIGINAL, 'short');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('weak_password');
  });

  it('refuses to "change" to the current password, keeping the forced-change flag', async () => {
    const result = await changeUserPassword(db, userId, ORIGINAL, ORIGINAL);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('weak_password');

    const { flag } = db
      .prepare('SELECT must_change_password AS flag FROM dashboard_users WHERE id = ?')
      .get(userId) as { flag: number };
    expect(flag).toBe(1);
  });

  it('checks strength before verifying the current password', async () => {
    // A weak new password must be reported as such even when the current
    // password is also wrong, so the user fixes the actionable problem first.
    const result = await changeUserPassword(db, userId, 'also-wrong', 'short');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('weak_password');
  });

  it('reports an unknown user', async () => {
    const result = await changeUserPassword(db, 9999, ORIGINAL, REPLACEMENT);
    expect(result).toEqual({ ok: false, reason: 'unknown_user' });
  });

  it('revokes every session by default', async () => {
    const a = createSession(db, userId, null, null);
    const b = createSession(db, userId, null, null);

    await changeUserPassword(db, userId, ORIGINAL, REPLACEMENT);

    expect(resolveSession(db, a.token)).toBeNull();
    expect(resolveSession(db, b.token)).toBeNull();
  });

  it('keeps the caller signed in when their token is passed', async () => {
    const keep = createSession(db, userId, null, null);
    const other = createSession(db, userId, null, null);

    await changeUserPassword(db, userId, ORIGINAL, REPLACEMENT, keep.token);

    expect(resolveSession(db, keep.token)).not.toBeNull();
    expect(resolveSession(db, other.token)).toBeNull();
  });

  it('leaves sessions alone when the change fails', async () => {
    const session = createSession(db, userId, null, null);
    await changeUserPassword(db, userId, 'wrong', REPLACEMENT);
    expect(resolveSession(db, session.token)).not.toBeNull();
  });
});
