import { describe, expect, it } from 'vitest';
import { mapAchievement, mapGameProgress, mapUserSummary, parseRaDate } from './mappers.ts';

describe('parseRaDate', () => {
  it('reads the space-separated RA format as UTC', () => {
    // Without the explicit Z this would be parsed as local time and shift by
    // hours, silently misplacing achievements in the timeline.
    expect(parseRaDate('2026-08-16 12:30:00')?.toISOString()).toBe('2026-08-16T12:30:00.000Z');
  });

  it('accepts an already-ISO value', () => {
    expect(parseRaDate('2026-08-16T12:30:00Z')?.toISOString()).toBe('2026-08-16T12:30:00.000Z');
  });

  it('returns null on junk', () => {
    expect(parseRaDate('')).toBeNull();
    expect(parseRaDate('not a date')).toBeNull();
    expect(parseRaDate(null)).toBeNull();
    expect(parseRaDate(42)).toBeNull();
  });
});

describe('mapAchievement', () => {
  const raw = {
    Date: '2026-08-16 12:30:00',
    HardcoreMode: '1',
    AchievementID: '12345',
    Title: 'Frog Power',
    Description: 'Restore Frog',
    BadgeName: '112233',
    Points: '10',
    GameTitle: 'Chrono Trigger',
    GameIcon: '/Images/056340.png',
    GameID: '319',
  };

  it('normalises stringly-typed numbers', () => {
    const mapped = mapAchievement(raw);
    expect(mapped).toMatchObject({
      achievementId: 12345,
      points: 10,
      gameId: 319,
      hardcore: true,
      title: 'Frog Power',
    });
  });

  it('reads HardcoreMode 0 as softcore', () => {
    expect(mapAchievement({ ...raw, HardcoreMode: '0' })?.hardcore).toBe(false);
  });

  it('drops entries without a usable id or date', () => {
    expect(mapAchievement({ ...raw, AchievementID: '0' })).toBeNull();
    expect(mapAchievement({ ...raw, Date: '' })).toBeNull();
    expect(mapAchievement(null)).toBeNull();
    expect(mapAchievement('nope')).toBeNull();
  });

  it('defaults missing text fields instead of emitting undefined', () => {
    const mapped = mapAchievement({ Date: raw.Date, AchievementID: '1' });
    expect(mapped).toMatchObject({ title: '', description: '', points: 0, gameId: 0 });
  });
});

describe('mapUserSummary', () => {
  it('merges profile and rank payloads', () => {
    const mapped = mapUserSummary(
      'kqesar',
      {
        User: 'kqesar',
        UserPic: '/UserPic/kqesar.png',
        TotalPoints: '12480',
        TotalSoftcorePoints: '340',
        TotalTruePoints: '31205',
      },
      { Rank: '1842', TotalRanked: '74310' },
    );

    expect(mapped).toEqual({
      username: 'kqesar',
      displayName: 'kqesar',
      avatarUrl: '/UserPic/kqesar.png',
      pointsHardcore: 12480,
      pointsSoftcore: 340,
      retroPoints: 31205,
      rank: 1842,
      totalRanked: 74310,
    });
  });

  it('accepts the alternate rank spellings', () => {
    const mapped = mapUserSummary('kqesar', {}, { UserRank: '5', NumRanked: '10' });
    expect(mapped).toMatchObject({ rank: 5, totalRanked: 10 });
  });

  it('falls back to the requested username and null rank', () => {
    const mapped = mapUserSummary('kqesar', {}, {});
    expect(mapped).toMatchObject({ username: 'kqesar', rank: null, totalRanked: null });
  });
});

describe('mapGameProgress', () => {
  const raw = {
    ID: '319',
    Title: 'Chrono Trigger',
    ImageIcon: '/Images/056340.png',
    Achievements: {
      '1': { ID: '1', Title: 'A', Points: '5', DateEarned: '2026-08-16 10:00:00' },
      '2': { ID: '2', Title: 'B', Points: '10', DateEarnedHardcore: '2026-08-16 11:00:00' },
      '3': { ID: '3', Title: 'C', Description: 'locked', Points: '25', BadgeName: '99' },
    },
  };

  it('counts earned against total', () => {
    expect(mapGameProgress(319, raw)).toMatchObject({
      earned: 2,
      total: 3,
      gameTitle: 'Chrono Trigger',
    });
  });

  it('returns the locked achievements for the missing-achievements panel', () => {
    const { lockedAchievements } = mapGameProgress(319, raw);
    expect(lockedAchievements).toEqual([
      { achievementId: 3, title: 'C', description: 'locked', points: 25, badgeName: '99' },
    ]);
  });

  it('survives a game with no achievements block', () => {
    expect(mapGameProgress(999, {})).toMatchObject({
      gameId: 999,
      earned: 0,
      total: 0,
      lockedAchievements: [],
    });
  });
});
