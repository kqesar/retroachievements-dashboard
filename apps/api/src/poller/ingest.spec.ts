import { beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type TDatabase } from '../db/index.ts';
import type { IRaAchievement } from '../ra/types.ts';
import { ingestAchievements, ingestStats } from './ingest.ts';

let db: TDatabase;
let accountId: number;

function achievement(id: number, earnedAt: string, hardcore = true): IRaAchievement {
  return {
    achievementId: id,
    title: `Achievement ${id}`,
    description: 'desc',
    points: 10,
    badgeName: '1234',
    gameId: 319,
    gameTitle: 'Chrono Trigger',
    gameIcon: '/i.png',
    hardcore,
    earnedAt: new Date(earnedAt),
  };
}

beforeEach(() => {
  db = openDatabase(':memory:');
  db.prepare('INSERT INTO ra_accounts (username, created_at) VALUES (?, ?)').run(
    'kqesar',
    Date.now(),
  );
  accountId = (
    db.prepare("SELECT id FROM ra_accounts WHERE username = 'kqesar'").get() as {
      id: number;
    }
  ).id;
});

describe('ingestAchievements', () => {
  it('inserts new achievements and reports them', () => {
    const result = ingestAchievements(
      db,
      accountId,
      [achievement(1, '2026-08-16T10:00:00Z'), achievement(2, '2026-08-16T11:00:00Z')],
      false,
    );
    expect(result.inserted).toHaveLength(2);
    expect(result.events).toHaveLength(2);
  });

  it('is idempotent, so overlapping poll windows cost nothing', () => {
    // This is what lets the backfill overlap on purpose and lets a chunk be
    // replayed safely.
    const batch = [achievement(1, '2026-08-16T10:00:00Z')];
    ingestAchievements(db, accountId, batch, false);
    const second = ingestAchievements(db, accountId, batch, false);

    expect(second.inserted).toHaveLength(0);
    expect(second.events).toHaveLength(0);

    const { count } = db.prepare('SELECT COUNT(*) AS count FROM achievements').get() as {
      count: number;
    };
    expect(count).toBe(1);
  });

  it('treats hardcore and softcore unlocks of the same achievement as distinct', () => {
    ingestAchievements(
      db,
      accountId,
      [achievement(1, '2026-08-16T10:00:00Z', true), achievement(1, '2026-08-16T10:00:00Z', false)],
      false,
    );
    const { count } = db.prepare('SELECT COUNT(*) AS count FROM achievements').get() as {
      count: number;
    };
    expect(count).toBe(2);
  });

  it('emits no event when seeding a newly tracked account', () => {
    // Importing recent history must not fire dozens of "just unlocked!" toasts.
    const result = ingestAchievements(
      db,
      accountId,
      [achievement(1, '2026-08-16T10:00:00Z'), achievement(2, '2026-08-16T11:00:00Z')],
      true,
    );
    expect(result.inserted).toHaveLength(2);
    expect(result.events).toHaveLength(0);
  });

  it('orders events oldest first so ids follow chronology', () => {
    const result = ingestAchievements(
      db,
      accountId,
      [achievement(2, '2026-08-16T11:00:00Z'), achievement(1, '2026-08-16T10:00:00Z')],
      false,
    );
    expect(result.inserted.map((a) => a.achievementId)).toEqual([1, 2]);
    expect(result.events[0]?.id).toBeLessThan(result.events[1]?.id ?? 0);
  });

  it('advances the account watermark to the newest unlock', () => {
    ingestAchievements(db, accountId, [achievement(1, '2026-08-16T10:00:00Z')], false);
    const { last } = db
      .prepare('SELECT last_achievement_at AS last FROM ra_accounts WHERE id = ?')
      .get(accountId) as { last: number };
    expect(last).toBe(Date.parse('2026-08-16T10:00:00Z'));
  });

  it('never moves the watermark backwards', () => {
    ingestAchievements(db, accountId, [achievement(2, '2026-08-16T12:00:00Z')], false);
    ingestAchievements(db, accountId, [achievement(1, '2026-08-16T09:00:00Z')], false);

    const { last } = db
      .prepare('SELECT last_achievement_at AS last FROM ra_accounts WHERE id = ?')
      .get(accountId) as { last: number };
    expect(last).toBe(Date.parse('2026-08-16T12:00:00Z'));
  });

  it('does nothing on an empty batch', () => {
    expect(ingestAchievements(db, accountId, [], false)).toEqual({ inserted: [], events: [] });
  });
});

describe('ingestStats', () => {
  const summary = {
    username: 'kqesar',
    displayName: 'kqesar',
    avatarUrl: '/u.png',
    pointsHardcore: 12480,
    pointsSoftcore: 340,
    retroPoints: 31205,
    rank: 1842,
    totalRanked: 74310,
  };

  it('emits an event on first ingest', () => {
    expect(ingestStats(db, accountId, summary)).not.toBeNull();
  });

  it('stays silent when nothing displayed actually changed', () => {
    // Avoids waking every connected dashboard on an unchanged poll.
    ingestStats(db, accountId, summary);
    expect(ingestStats(db, accountId, summary)).toBeNull();
  });

  it('emits again once points move', () => {
    ingestStats(db, accountId, summary);
    expect(ingestStats(db, accountId, { ...summary, pointsHardcore: 12490 })).not.toBeNull();
  });

  it('emits when only the rank moves', () => {
    ingestStats(db, accountId, summary);
    expect(ingestStats(db, accountId, { ...summary, rank: 1800 })).not.toBeNull();
  });

  it('backfills the account display name and avatar', () => {
    ingestStats(db, accountId, summary);
    const row = db
      .prepare(
        'SELECT display_name AS displayName, avatar_url AS avatarUrl FROM ra_accounts WHERE id = ?',
      )
      .get(accountId) as { displayName: string; avatarUrl: string };
    expect(row).toMatchObject({ displayName: 'kqesar', avatarUrl: '/u.png' });
  });
});
