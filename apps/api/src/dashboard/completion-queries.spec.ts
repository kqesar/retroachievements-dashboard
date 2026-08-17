import { beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type TDatabase } from '../db/index.ts';
import { getAccountStanding, listConsoleStanding } from './completion-queries.ts';

const SNES = { id: 3, name: 'SNES/Super Famicom' };
const MD = { id: 1, name: 'Genesis/Mega Drive' };

describe('per-console standing', () => {
  let db: TDatabase;
  let accountId: number;

  function addGame(
    gameId: number,
    console_: { id: number; name: string },
    award: string | null,
    numAwarded: number,
    numAwardedHardcore: number,
  ): void {
    db.prepare(
      `INSERT INTO account_completion
         (ra_account_id, game_id, title, icon, console_id, console_name, max_possible,
          num_awarded, num_awarded_hardcore, highest_award_kind, updated_at)
       VALUES (?, ?, ?, NULL, ?, ?, 50, ?, ?, ?, ?)`,
    ).run(
      accountId,
      gameId,
      `Game ${gameId}`,
      console_.id,
      console_.name,
      numAwarded,
      numAwardedHardcore,
      award,
      Date.now(),
    );
  }

  beforeEach(() => {
    db = openDatabase(':memory:');
    accountId = Number(
      db
        .prepare('INSERT INTO ra_accounts (username, created_at) VALUES (?, ?)')
        .run('Player', Date.now()).lastInsertRowid,
    );

    addGame(1, SNES, 'mastered', 50, 50);
    addGame(2, SNES, 'completed', 50, 10);
    addGame(3, SNES, 'beaten-hardcore', 30, 30);
    addGame(4, SNES, 'beaten-softcore', 30, 0);
    addGame(5, SNES, null, 12, 12);
    addGame(6, SNES, null, 8, 0);
    addGame(7, MD, 'mastered', 40, 40);
  });

  it('never counts a mastered game as beaten as well', () => {
    // RetroAchievements keeps a single highest award, so the columns are
    // disjoint. Getting this wrong is what makes the beaten column look broken.
    const snes = listConsoleStanding(db, accountId).find((row) => row.consoleId === SNES.id);

    expect(snes).toMatchObject({
      masteredHardcore: 1,
      beatenHardcore: 1,
      masteredSoftcore: 1,
      beatenSoftcore: 1,
    });
  });

  it('counts in-progress games per mode', () => {
    const snes = listConsoleStanding(db, accountId).find((row) => row.consoleId === SNES.id);

    // Game 5 has hardcore unlocks, game 6 softcore only; both lack an award.
    expect(snes?.inProgressHardcore).toBe(1);
    expect(snes?.inProgressSoftcore).toBe(2);
  });

  it('groups by console and orders by library size', () => {
    const rows = listConsoleStanding(db, accountId);

    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ consoleName: SNES.name, games: 6 });
    expect(rows[1]).toMatchObject({ consoleName: MD.name, games: 1 });
  });

  it('still counts a console missing from the reference list', () => {
    // The icon is decoration; a LEFT JOIN keeps the row rather than dropping a
    // whole console because its icon was never fetched.
    const rows = listConsoleStanding(db, accountId);
    expect(rows.every((row) => row.iconUrl === null)).toBe(true);
    expect(rows.reduce((sum, row) => sum + row.games, 0)).toBe(7);
  });

  it('reports syncedAt as null until the first walk completes', () => {
    expect(getAccountStanding(db, accountId).syncedAt).toBeNull();

    db.prepare('UPDATE ra_accounts SET completion_synced_at = ? WHERE id = ?').run(123, accountId);
    expect(getAccountStanding(db, accountId).syncedAt).toBe(123);
  });
});
