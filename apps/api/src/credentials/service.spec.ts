import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SecretBox } from '../crypto/secret-box.ts';
import { openDatabase, type TDatabase } from '../db/index.ts';
import { RaApiError } from '../ra/errors.ts';
import type { IRaClient } from '../ra/types.ts';
import {
  getCredentialsStatus,
  getDecryptedKey,
  markCredentialsInvalid,
  revokeCredentials,
  setCredentials,
} from './service.ts';

const SECRET = 'c'.repeat(48);

let db: TDatabase;
let box: SecretBox;
let userId: number;

function insertUser(login: string): number {
  db.prepare(
    `INSERT INTO dashboard_users (login, password_hash, role, created_at)
     VALUES (?, 'x', 'user', ?)`,
  ).run(login, Date.now());
  return (db.prepare('SELECT id FROM dashboard_users WHERE login = ?').get(login) as { id: number })
    .id;
}

/** Minimal stub; only `verifyCredentials` matters for this service. */
function stubClient(verify: IRaClient['verifyCredentials']): IRaClient {
  return {
    verifyCredentials: verify,
    getUserSummary: vi.fn(),
    getAchievementsEarnedBetween: vi.fn(),
    getGameProgress: vi.fn(),
  } as unknown as IRaClient;
}

const accepting = stubClient(async () => true);
const rejecting = stubClient(async () => false);
const offline = stubClient(async () => {
  throw new RaApiError('network', 'boom');
});

beforeEach(() => {
  db = openDatabase(':memory:');
  box = new SecretBox(SECRET);
  userId = insertUser('player');
});

describe('setCredentials', () => {
  it('stores the key encrypted, never in clear text', async () => {
    await setCredentials(db, box, accepting, userId, 'kqesar', 'SECRET_API_KEY');

    const { encrypted } = db
      .prepare('SELECT ra_api_key_enc AS encrypted FROM dashboard_users WHERE id = ?')
      .get(userId) as { encrypted: string };

    expect(encrypted).not.toContain('SECRET_API_KEY');
    expect(getDecryptedKey(db, box, userId)).toBe('SECRET_API_KEY');
  });

  it('marks the key valid and returns a masked view', async () => {
    const result = await setCredentials(db, box, accepting, userId, 'kqesar', 'abcdef123456');
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.status).toMatchObject({ raUsername: 'kqesar', status: 'valid' });
      expect(result.status.maskedKey).toBe('••••3456');
    }
  });

  it('rejects a pair RetroAchievements refuses, storing nothing', async () => {
    const result = await setCredentials(db, box, rejecting, userId, 'kqesar', 'bad');
    expect(result).toEqual({ ok: false, reason: 'rejected' });
    expect(getCredentialsStatus(db, userId).status).toBe('missing');
  });

  it('reports a network failure as unreachable, not as a wrong key', async () => {
    // Critical distinction: an outage must never tell users their key is wrong.
    const result = await setCredentials(db, box, offline, userId, 'kqesar', 'good');
    expect(result).toEqual({ ok: false, reason: 'unreachable' });
    expect(getCredentialsStatus(db, userId).status).toBe('missing');
  });

  it('tracks the RA account and subscribes the user as primary', async () => {
    await setCredentials(db, box, accepting, userId, 'kqesar', 'key12345');

    const row = db
      .prepare(
        `SELECT a.username, s.is_primary AS isPrimary
           FROM subscriptions s JOIN ra_accounts a ON a.id = s.ra_account_id
          WHERE s.dashboard_user_id = ?`,
      )
      .get(userId) as { username: string; isPrimary: number };

    expect(row).toMatchObject({ username: 'kqesar', isPrimary: 1 });
  });

  it('reuses one RA account row when two users track the same username', async () => {
    const otherId = insertUser('other');
    await setCredentials(db, box, accepting, userId, 'shared', 'key12345');
    await setCredentials(db, box, accepting, otherId, 'shared', 'key67890');

    const { count } = db.prepare('SELECT COUNT(*) AS count FROM ra_accounts').get() as {
      count: number;
    };
    // The poller must query a shared username once, not once per subscriber.
    expect(count).toBe(1);
  });

  it('demotes the previous primary when onboarding is redone', async () => {
    await setCredentials(db, box, accepting, userId, 'first', 'key12345');
    await setCredentials(db, box, accepting, userId, 'second', 'key12345');

    const primaries = db
      .prepare(
        `SELECT a.username FROM subscriptions s JOIN ra_accounts a ON a.id = s.ra_account_id
          WHERE s.dashboard_user_id = ? AND s.is_primary = 1`,
      )
      .all(userId) as Array<{ username: string }>;

    expect(primaries).toEqual([{ username: 'second' }]);
  });
});

describe('getDecryptedKey', () => {
  it('returns null when no key is stored', () => {
    expect(getDecryptedKey(db, box, userId)).toBeNull();
  });

  it('returns null when the master secret changed', async () => {
    await setCredentials(db, box, accepting, userId, 'kqesar', 'key12345');
    expect(getDecryptedKey(db, new SecretBox('d'.repeat(48)), userId)).toBeNull();
  });

  it('refuses a key envelope copied onto another user', async () => {
    const otherId = insertUser('thief');
    await setCredentials(db, box, accepting, userId, 'kqesar', 'key12345');

    const { encrypted } = db
      .prepare('SELECT ra_api_key_enc AS encrypted FROM dashboard_users WHERE id = ?')
      .get(userId) as { encrypted: string };
    db.prepare('UPDATE dashboard_users SET ra_api_key_enc = ? WHERE id = ?').run(
      encrypted,
      otherId,
    );

    expect(getDecryptedKey(db, box, otherId)).toBeNull();
  });
});

describe('status transitions', () => {
  it('never exposes the encrypted envelope in the status payload', async () => {
    await setCredentials(db, box, accepting, userId, 'kqesar', 'key12345');
    const status = getCredentialsStatus(db, userId);
    expect(status.maskedKey).toBe('••••••••');
    expect(JSON.stringify(status)).not.toContain('key12345');
  });

  it('marks a key invalid without deleting it', async () => {
    await setCredentials(db, box, accepting, userId, 'kqesar', 'key12345');
    markCredentialsInvalid(db, userId);

    expect(getCredentialsStatus(db, userId).status).toBe('invalid');
    // Kept so the owner sees which account needs a fresh key.
    expect(getDecryptedKey(db, box, userId)).toBe('key12345');
  });

  it('wipes the key on revocation', async () => {
    await setCredentials(db, box, accepting, userId, 'kqesar', 'key12345');
    revokeCredentials(db, userId);

    expect(getCredentialsStatus(db, userId)).toMatchObject({ status: 'missing', maskedKey: null });
    expect(getDecryptedKey(db, box, userId)).toBeNull();
  });

  it('reports missing for an unknown user', () => {
    expect(getCredentialsStatus(db, 9999).status).toBe('missing');
  });
});
