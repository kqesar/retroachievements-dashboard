import { describe, expect, it } from 'vitest';
import type { IGameAchievement, TAchievementType } from '../api/endpoints.ts';
import {
  applyFilters,
  DEFAULT_FILTERS,
  earnedAt,
  type IPlayerCounts,
  isPristine,
  rarity,
  summarise,
} from './game-filters.ts';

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
    trueRatio: 5,
    type: 'progression',
    earnedAt: 1000,
    earnedHardcoreAt: 1000,
    numAwarded: 900,
  }),
  achievement({
    achievementId: 2,
    displayOrder: 2,
    points: 50,
    trueRatio: 400,
    type: 'missable',
    numAwarded: 100,
  }),
  achievement({
    achievementId: 3,
    displayOrder: 3,
    points: 25,
    trueRatio: 60,
    type: 'win_condition',
    earnedAt: 2000,
    numAwarded: 500,
  }),
  achievement({
    achievementId: 4,
    displayOrder: 4,
    points: 10,
    trueRatio: 20,
    type: null,
    numAwarded: 300,
  }),
];

const players: IPlayerCounts = { casual: 1000, hardcore: 400 };
const filters = (overrides = {}) => ({ ...DEFAULT_FILTERS, ...overrides });
const ids = (list: IGameAchievement[]) => list.map((entry) => entry.achievementId);

describe('applyFilters — ordering', () => {
  it('defaults to RetroAchievements display order', () => {
    expect(ids(applyFilters(set, filters(), players))).toEqual([1, 2, 3, 4]);
  });

  it('never reorders when an achievement unlocks', () => {
    // The load-bearing guarantee of the per-game screen: an unlock arriving
    // over SSE must not move rows, or the reader's viewport jumps.
    const before = ids(applyFilters(set, filters(), players));

    const afterUnlock = set.map((entry) =>
      entry.achievementId === 2 ? { ...entry, earnedAt: 3000, earnedHardcoreAt: 3000 } : entry,
    );

    expect(ids(applyFilters(afterUnlock, filters(), players))).toEqual(before);
  });

  it('sorts by points, rarest-first by rarity, and newest-first by unlock date', () => {
    expect(ids(applyFilters(set, filters({ sort: 'points', direction: 'desc' }), players))).toEqual(
      [2, 3, 4, 1],
    );
    expect(ids(applyFilters(set, filters({ sort: 'rarity', direction: 'asc' }), players))).toEqual([
      2, 4, 3, 1,
    ]);
    expect(ids(applyFilters(set, filters({ sort: 'earned', direction: 'desc' }), players))).toEqual(
      [3, 1, 2, 4],
    );
  });

  it('sorts by RetroPoints independently of the plain points', () => {
    // Achievement 3 is worth half of 2 in points but a seventh in RetroPoints;
    // the two orders are genuinely different claims about difficulty.
    expect(
      ids(applyFilters(set, filters({ sort: 'retropoints', direction: 'desc' }), players)),
    ).toEqual([2, 3, 4, 1]);
  });

  it('reverses exactly, tie-break included, when the direction flips', () => {
    const descending = ids(
      applyFilters(set, filters({ sort: 'points', direction: 'desc' }), players),
    );
    const ascending = ids(
      applyFilters(set, filters({ sort: 'points', direction: 'asc' }), players),
    );

    expect(ascending).toEqual([...descending].reverse());
  });

  it('breaks every tie on display order, in both directions', () => {
    // An unstable comparator would let equal rows swap on each re-render, which
    // is the same visible defect as re-sorting. The tie-break also stays in
    // RetroAchievements' sequence when the direction flips: reversing "points"
    // must not silently reverse rows that have the same points.
    const tied = [
      achievement({ achievementId: 9, displayOrder: 9, points: 10 }),
      achievement({ achievementId: 7, displayOrder: 7, points: 10 }),
      achievement({ achievementId: 8, displayOrder: 8, points: 10 }),
    ];

    expect(ids(applyFilters(tied, filters({ sort: 'points', direction: 'asc' }), players))).toEqual(
      [7, 8, 9],
    );
    expect(
      ids(applyFilters(tied, filters({ sort: 'points', direction: 'desc' }), players)),
    ).toEqual([7, 8, 9]);
  });

  it('does not mutate the input array', () => {
    const source = [...set];
    applyFilters(source, filters({ sort: 'points' }), players);
    expect(ids(source)).toEqual([1, 2, 3, 4]);
  });
});

describe('applyFilters — selection', () => {
  it('splits unlocked from remaining', () => {
    expect(ids(applyFilters(set, filters({ status: 'earned' }), players))).toEqual([1, 3]);
    expect(ids(applyFilters(set, filters({ status: 'locked' }), players))).toEqual([2, 4]);
  });

  it('treats a softcore-only unlock as locked in hardcore', () => {
    // Achievement 3 was earned softcore only; asking for hardcore progress
    // must not count it.
    expect(
      ids(applyFilters(set, filters({ status: 'earned', mode: 'hardcore' }), players)),
    ).toEqual([1]);
    expect(
      ids(applyFilters(set, filters({ status: 'earned', mode: 'softcore' }), players)),
    ).toEqual([1, 3]);
  });

  it('keeps only the selected types, and every type when none is selected', () => {
    const types: TAchievementType[] = ['missable'];
    expect(ids(applyFilters(set, filters({ types }), players))).toEqual([2]);
    expect(ids(applyFilters(set, filters({ types: [] }), players))).toHaveLength(4);
  });

  it('combines type and status', () => {
    const types: TAchievementType[] = ['missable', 'win_condition'];
    expect(ids(applyFilters(set, filters({ types, status: 'locked' }), players))).toEqual([2]);
  });
});

describe('applyFilters — search', () => {
  const named = [
    achievement({ achievementId: 1, displayOrder: 1, title: 'Résurrection' }),
    achievement({ achievementId: 2, displayOrder: 2, title: 'Boss Rush' }),
    achievement({
      achievementId: 3,
      displayOrder: 3,
      title: 'Quiet',
      description: 'Beat the boss',
    }),
  ];

  it('matches the title and the description', () => {
    expect(ids(applyFilters(named, filters({ search: 'boss' }), players))).toEqual([2, 3]);
  });

  it('ignores case and accents', () => {
    // "resurrection" typed on a keyboard without dead keys must still find it.
    expect(ids(applyFilters(named, filters({ search: 'RESURRECTION' }), players))).toEqual([1]);
  });

  it('treats a blank term as no filter', () => {
    expect(ids(applyFilters(named, filters({ search: '   ' }), players))).toHaveLength(3);
  });
});

describe('isPristine', () => {
  it('is true only for the untouched view', () => {
    expect(isPristine(DEFAULT_FILTERS)).toBe(true);
    expect(isPristine(filters({ search: '  ' }))).toBe(true);
    expect(isPristine(filters({ status: 'locked' }))).toBe(false);
    expect(isPristine(filters({ types: ['missable'] }))).toBe(false);
    expect(isPristine(filters({ direction: 'desc' }))).toBe(false);
  });
});

describe('summarise', () => {
  it('counts unlocks, points, RetroPoints and the missables still at risk', () => {
    expect(summarise(set, 'all')).toEqual({
      earned: 2,
      total: 4,
      percent: 50,
      pointsEarned: 30,
      pointsTotal: 90,
      retroPointsEarned: 65,
      retroPointsTotal: 485,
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
    expect(rarity(achievement({ numAwarded: 250 }), players)).toBeCloseTo(0.25);
  });

  it('reads the hardcore counts when hardcore is the selected mode', () => {
    // 250/1000 casual and 40/400 hardcore are different answers to different
    // questions; a hardcore player is asking the second one.
    const entry = achievement({ numAwarded: 250, numAwardedHardcore: 40 });
    expect(rarity(entry, players, 'hardcore')).toBeCloseTo(0.1);
    expect(rarity(entry, players, 'softcore')).toBeCloseTo(0.25);
  });

  it('distinguishes "nobody has it" from "we cannot tell"', () => {
    // Null hides the figure; 0 would claim nobody earned it.
    expect(rarity(achievement({ numAwarded: 0 }), players)).toBe(0);
    expect(rarity(achievement({ numAwarded: 5 }), { casual: 0, hardcore: 0 })).toBeNull();
  });

  it('caps at 100 % when RetroAchievements reports more awards than players', () => {
    expect(rarity(achievement({ numAwarded: 1200 }), players)).toBe(1);
  });

  it('takes the earliest unlock across both modes', () => {
    expect(earnedAt(achievement({ earnedAt: 5, earnedHardcoreAt: 9 }))).toBe(5);
    expect(earnedAt(achievement({ earnedAt: null, earnedHardcoreAt: 9 }))).toBe(9);
    expect(earnedAt(achievement())).toBeNull();
  });
});
