import { describe, expect, it } from 'vitest';
import type { IGameAchievement, TAchievementType } from '../api/endpoints.ts';
import { applyFilters, DEFAULT_FILTERS, earnedAt, rarity, summarise } from './game-filters.ts';

function achievement(overrides: Partial<IGameAchievement> = {}): IGameAchievement {
  return {
    achievementId: 1,
    title: 'A',
    description: '',
    points: 10,
    trueRatio: 10,
    badgeName: null,
    type: null,
    displayOrder: 1,
    numAwarded: 100,
    numAwardedHardcore: 50,
    earnedAt: null,
    earnedHardcoreAt: null,
    ...overrides,
  };
}

const set: IGameAchievement[] = [
  achievement({
    achievementId: 1,
    displayOrder: 1,
    points: 5,
    type: 'progression',
    earnedAt: 1000,
    earnedHardcoreAt: 1000,
    numAwarded: 900,
  }),
  achievement({ achievementId: 2, displayOrder: 2, points: 50, type: 'missable', numAwarded: 100 }),
  achievement({
    achievementId: 3,
    displayOrder: 3,
    points: 25,
    type: 'win_condition',
    earnedAt: 2000,
    numAwarded: 500,
  }),
  achievement({ achievementId: 4, displayOrder: 4, points: 10, type: null, numAwarded: 300 }),
];

const filters = (overrides = {}) => ({ ...DEFAULT_FILTERS, ...overrides });
const ids = (list: IGameAchievement[]) => list.map((entry) => entry.achievementId);

describe('applyFilters — ordering', () => {
  it('defaults to RetroAchievements display order', () => {
    expect(ids(applyFilters(set, filters(), 1000))).toEqual([1, 2, 3, 4]);
  });

  it('never reorders when an achievement unlocks', () => {
    // The load-bearing guarantee of the per-game screen: an unlock arriving
    // over SSE must not move rows, or the reader's viewport jumps.
    const before = ids(applyFilters(set, filters(), 1000));

    const afterUnlock = set.map((entry) =>
      entry.achievementId === 2 ? { ...entry, earnedAt: 3000, earnedHardcoreAt: 3000 } : entry,
    );

    expect(ids(applyFilters(afterUnlock, filters(), 1000))).toEqual(before);
  });

  it('sorts by points, rarest-first by rarity, and newest-first by unlock date', () => {
    expect(ids(applyFilters(set, filters({ sort: 'points' }), 1000))).toEqual([2, 3, 4, 1]);
    expect(ids(applyFilters(set, filters({ sort: 'rarity' }), 1000))).toEqual([2, 4, 3, 1]);
    expect(ids(applyFilters(set, filters({ sort: 'earned' }), 1000))).toEqual([3, 1, 2, 4]);
  });

  it('breaks every tie on display order so the comparator is total', () => {
    // An unstable comparator would let equal rows swap on each re-render,
    // which is the same visible defect as re-sorting.
    const tied = [
      achievement({ achievementId: 9, displayOrder: 9, points: 10 }),
      achievement({ achievementId: 7, displayOrder: 7, points: 10 }),
      achievement({ achievementId: 8, displayOrder: 8, points: 10 }),
    ];

    expect(ids(applyFilters(tied, filters({ sort: 'points' }), 1000))).toEqual([7, 8, 9]);
  });

  it('does not mutate the input array', () => {
    const source = [...set];
    applyFilters(source, filters({ sort: 'points' }), 1000);
    expect(ids(source)).toEqual([1, 2, 3, 4]);
  });
});

describe('applyFilters — selection', () => {
  it('splits unlocked from remaining', () => {
    expect(ids(applyFilters(set, filters({ status: 'earned' }), 1000))).toEqual([1, 3]);
    expect(ids(applyFilters(set, filters({ status: 'locked' }), 1000))).toEqual([2, 4]);
  });

  it('treats a softcore-only unlock as locked in hardcore', () => {
    // Achievement 3 was earned softcore only; asking for hardcore progress
    // must not count it.
    expect(ids(applyFilters(set, filters({ status: 'earned', mode: 'hardcore' }), 1000))).toEqual([
      1,
    ]);
    expect(ids(applyFilters(set, filters({ status: 'earned', mode: 'softcore' }), 1000))).toEqual([
      1, 3,
    ]);
  });

  it('keeps only the selected types, and every type when none is selected', () => {
    const types: TAchievementType[] = ['missable'];
    expect(ids(applyFilters(set, filters({ types }), 1000))).toEqual([2]);
    expect(ids(applyFilters(set, filters({ types: [] }), 1000))).toHaveLength(4);
  });

  it('combines type and status', () => {
    const types: TAchievementType[] = ['missable', 'win_condition'];
    expect(ids(applyFilters(set, filters({ types, status: 'locked' }), 1000))).toEqual([2]);
  });
});

describe('summarise', () => {
  it('counts unlocks, points and the missables still at risk', () => {
    expect(summarise(set, 'all')).toEqual({
      earned: 2,
      total: 4,
      percent: 50,
      pointsEarned: 30,
      pointsTotal: 90,
      missablesLeft: 1,
    });
  });

  it('recounts against hardcore when that mode is selected', () => {
    expect(summarise(set, 'hardcore')).toMatchObject({ earned: 1, percent: 25, pointsEarned: 5 });
  });

  it('reports 0 % rather than dividing by zero on an empty set', () => {
    expect(summarise([], 'all')).toMatchObject({ percent: 0, total: 0, missablesLeft: 0 });
  });
});

describe('rarity and earnedAt', () => {
  it('returns the share of players holding the achievement', () => {
    expect(rarity(achievement({ numAwarded: 250 }), 1000)).toBeCloseTo(0.25);
  });

  it('distinguishes "nobody has it" from "we cannot tell"', () => {
    // Null hides the figure; 0 would claim nobody earned it.
    expect(rarity(achievement({ numAwarded: 0 }), 1000)).toBe(0);
    expect(rarity(achievement({ numAwarded: 5 }), 0)).toBeNull();
  });

  it('caps at 100 % when RetroAchievements reports more awards than players', () => {
    expect(rarity(achievement({ numAwarded: 1200 }), 1000)).toBe(1);
  });

  it('takes the earliest unlock across both modes', () => {
    expect(earnedAt(achievement({ earnedAt: 5, earnedHardcoreAt: 9 }))).toBe(5);
    expect(earnedAt(achievement({ earnedAt: null, earnedHardcoreAt: 9 }))).toBe(9);
    expect(earnedAt(achievement())).toBeNull();
  });
});
