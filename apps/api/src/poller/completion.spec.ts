import { describe, expect, it } from 'vitest';
import { openDatabase, type TDatabase } from '../db/index.ts';
import type { IRaCompletionEntry } from '../ra/types.ts';
import {
  shouldRefreshConsoles,
  shouldSyncCompletion,
  storeCompletion,
  storeConsoles,
} from './completion.ts';

const HOUR = 60 * 60 * 1000;
const NOW = 1_800_000_000_000;

describe('shouldSyncCompletion', () => {
  it('always syncs an account that has never been walked', () => {
    expect(
      shouldSyncCompletion({ id: 1, lastAchievementAt: null, completionSyncedAt: null }, 6, NOW),
    ).toBe(true);
  });

  it('refuses inside the refresh interval, however active the account', () => {
    expect(
      shouldSyncCompletion(
        { id: 1, lastAchievementAt: NOW - HOUR, completionSyncedAt: NOW - 2 * HOUR },
        6,
        NOW,
      ),
    ).toBe(false);
  });

  it('refuses a dormant account even long past the interval', () => {
    // The decisive rule: without new activity the answer cannot have changed,
    // and this is the most expensive call in the application.
    expect(
      shouldSyncCompletion(
        { id: 1, lastAchievementAt: NOW - 400 * HOUR, completionSyncedAt: NOW - 300 * HOUR },
        6,
        NOW,
      ),
    ).toBe(false);
    expect(
      shouldSyncCompletion(
        { id: 1, lastAchievementAt: null, completionSyncedAt: NOW - 99 * HOUR },
        6,
        NOW,
      ),
    ).toBe(false);
  });

  it('syncs once both the interval has passed and something was unlocked', () => {
    expect(
      shouldSyncCompletion(
        { id: 1, lastAchievementAt: NOW - HOUR, completionSyncedAt: NOW - 10 * HOUR },
        6,
        NOW,
      ),
    ).toBe(true);
  });
});

function entry(overrides: Partial<IRaCompletionEntry> = {}): IRaCompletionEntry {
  return {
    gameId: 1,
    title: 'Game',
    icon: '/Images/1.png',
    consoleId: 3,
    consoleName: 'SNES/Super Famicom',
    maxPossible: 10,
    numAwarded: 5,
    numAwardedHardcore: 5,
    highestAwardKind: null,
    highestAwardDate: null,
    mostRecentAwardDate: null,
    ...overrides,
  };
}

function seedAccount(db: TDatabase): number {
  const result = db
    .prepare('INSERT INTO ra_accounts (username, created_at) VALUES (?, ?)')
    .run('Player', Date.now());
  return Number(result.lastInsertRowid);
}

describe('storeCompletion', () => {
  let db: TDatabase;
  let accountId: number;

  const rows = () =>
    db
      .prepare(
        'SELECT game_id AS gameId FROM account_completion WHERE ra_account_id = ? ORDER BY game_id',
      )
      .all(accountId)
      .map((row) => (row as { gameId: number }).gameId);

  const syncedAt = () =>
    (
      db
        .prepare('SELECT completion_synced_at AS at FROM ra_accounts WHERE id = ?')
        .get(accountId) as {
        at: number | null;
      }
    ).at;

  const setup = () => {
    db = openDatabase(':memory:');
    accountId = seedAccount(db);
  };

  it('stamps the account only when the walk completed', () => {
    setup();
    storeCompletion(db, accountId, [entry({ gameId: 1 })], false);
    // A truncated walk must not look finished, or the missing tail is never
    // fetched.
    expect(syncedAt()).toBeNull();

    storeCompletion(db, accountId, [entry({ gameId: 1 })], true);
    expect(syncedAt()).not.toBeNull();
    db.close();
  });

  it('drops games that left the library on a complete walk', () => {
    setup();
    storeCompletion(db, accountId, [entry({ gameId: 1 }), entry({ gameId: 2 })], true);
    expect(rows()).toEqual([1, 2]);

    // Game 2 is gone upstream — an upsert-only sync would count it forever.
    storeCompletion(db, accountId, [entry({ gameId: 1 })], true);
    expect(rows()).toEqual([1]);
    db.close();
  });

  it('keeps unseen games when the walk was truncated', () => {
    setup();
    storeCompletion(db, accountId, [entry({ gameId: 1 }), entry({ gameId: 2 })], true);
    storeCompletion(db, accountId, [entry({ gameId: 1 })], false);
    expect(rows()).toEqual([1, 2]);
    db.close();
  });

  it('updates an existing game rather than duplicating it', () => {
    setup();
    storeCompletion(db, accountId, [entry({ gameId: 1, numAwarded: 5 })], true);
    storeCompletion(
      db,
      accountId,
      [entry({ gameId: 1, numAwarded: 10, highestAwardKind: 'mastered' })],
      true,
    );

    const row = db
      .prepare(
        'SELECT num_awarded AS n, highest_award_kind AS kind FROM account_completion WHERE game_id = 1',
      )
      .get() as { n: number; kind: string };
    expect(rows()).toEqual([1]);
    expect(row).toMatchObject({ n: 10, kind: 'mastered' });
    db.close();
  });
});

describe('consoles reference', () => {
  it('is refreshed when empty and left alone while fresh', () => {
    const db = openDatabase(':memory:');
    expect(shouldRefreshConsoles(db, 30)).toBe(true);

    storeConsoles(db, [
      {
        consoleId: 3,
        name: 'SNES/Super Famicom',
        iconUrl: 'https://static.retroachievements.org/assets/images/system/snes.png',
        isGameSystem: true,
        active: true,
      },
    ]);

    expect(shouldRefreshConsoles(db, 30)).toBe(false);
    // 31 days later it is due again.
    expect(shouldRefreshConsoles(db, 30, Date.now() + 31 * 24 * HOUR)).toBe(true);
    db.close();
  });
});
