import { describe, expect, it } from 'vitest';
import {
  intervalFor,
  isDue,
  selectTier,
  shouldAutoPause,
  shouldFetchSecondaryData,
  TIER_INTERVALS,
} from './tiers.ts';

const NOW = Date.UTC(2026, 7, 16, 12, 0, 0);
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const ago = (ms: number) => NOW - ms;

describe('selectTier', () => {
  it('promotes a watched account to live regardless of inactivity', () => {
    // Wake-on-visit: opening the dashboard is the strongest signal of interest.
    expect(selectTier({ lastAchievementAt: ago(200 * DAY), isWatched: true, now: NOW })).toBe(
      'live',
    );
  });

  it('walks down the ladder as inactivity grows', () => {
    const tierAfter = (inactive: number) =>
      selectTier({ lastAchievementAt: ago(inactive), isWatched: false, now: NOW });

    expect(tierAfter(MINUTE)).toBe('hot');
    expect(tierAfter(HOUR)).toBe('warm');
    expect(tierAfter(6 * HOUR)).toBe('cool');
    expect(tierAfter(3 * DAY)).toBe('idle');
    expect(tierAfter(14 * DAY)).toBe('dormant');
    expect(tierAfter(200 * DAY)).toBe('deep');
  });

  it('places boundaries on the lower tier', () => {
    const at = (inactive: number) =>
      selectTier({ lastAchievementAt: ago(inactive), isWatched: false, now: NOW });

    expect(at(20 * MINUTE - 1)).toBe('hot');
    expect(at(20 * MINUTE)).toBe('warm');
    expect(at(30 * DAY - 1)).toBe('dormant');
    expect(at(30 * DAY)).toBe('deep');
  });

  it('starts a never-active account at cool rather than hot', () => {
    expect(selectTier({ lastAchievementAt: null, isWatched: false, now: NOW })).toBe('cool');
  });

  it('tolerates a timestamp in the future without going negative', () => {
    expect(selectTier({ lastAchievementAt: NOW + HOUR, isWatched: false, now: NOW })).toBe('hot');
  });
});

describe('interval ladder', () => {
  it('never speeds up as tiers get colder', () => {
    const order = ['live', 'hot', 'warm', 'cool', 'idle', 'dormant', 'deep'] as const;
    const intervals = order.map((tier) => TIER_INTERVALS[tier]);
    const sorted = [...intervals].sort((a, b) => a - b);
    expect(intervals).toEqual(sorted);
  });

  it('keeps a dormant account under a handful of calls per day', () => {
    expect(DAY / intervalFor('dormant')).toBeLessThanOrEqual(4);
    expect(DAY / intervalFor('deep')).toBeLessThanOrEqual(1);
  });
});

describe('shouldAutoPause', () => {
  it('pauses an account silent past the threshold', () => {
    expect(
      shouldAutoPause({ lastAchievementAt: ago(120 * DAY), isWatched: false, now: NOW }, 90),
    ).toBe(true);
  });

  it('keeps polling just below the threshold', () => {
    expect(
      shouldAutoPause({ lastAchievementAt: ago(89 * DAY), isWatched: false, now: NOW }, 90),
    ).toBe(false);
  });

  it('never pauses an account someone is watching', () => {
    expect(
      shouldAutoPause({ lastAchievementAt: ago(400 * DAY), isWatched: true, now: NOW }, 90),
    ).toBe(false);
  });

  it('never pauses an account that has not been seeded yet', () => {
    expect(shouldAutoPause({ lastAchievementAt: null, isWatched: false, now: NOW }, 90)).toBe(
      false,
    );
  });
});

describe('isDue', () => {
  it('treats a never-polled account as due', () => {
    expect(isDue(null, 'cool', NOW)).toBe(true);
  });

  it('waits for the tier interval to elapse', () => {
    expect(isDue(ago(intervalFor('cool') - 1), 'cool', NOW)).toBe(false);
    expect(isDue(ago(intervalFor('cool')), 'cool', NOW)).toBe(true);
  });
});

describe('shouldFetchSecondaryData', () => {
  it('skips stats and progress once deeply dormant', () => {
    expect(shouldFetchSecondaryData('dormant')).toBe(false);
    expect(shouldFetchSecondaryData('deep')).toBe(false);
  });

  it('keeps them for active tiers', () => {
    for (const tier of ['live', 'hot', 'warm', 'cool', 'idle'] as const) {
      expect(shouldFetchSecondaryData(tier)).toBe(true);
    }
  });
});

describe('cost of a long absence', () => {
  /**
   * Integrates the ladder over each span of inactivity. Day-granularity would
   * be wrong here: `hot` lasts twenty minutes, not a whole day.
   */
  function callsOverSixMonths(): number {
    const boundaries = [0, 20 * MINUTE, 3 * HOUR, DAY, 7 * DAY, 30 * DAY, 90 * DAY];
    let calls = 0;

    for (let i = 0; i < boundaries.length - 1; i += 1) {
      const start = boundaries[i] ?? 0;
      const end = boundaries[i + 1] ?? 0;
      // Sample just inside the span so the tier is unambiguous.
      const tier = selectTier({ lastAchievementAt: ago(start + 1), isWatched: false, now: NOW });
      calls += (end - start) / intervalFor(tier);
    }

    // Past the auto-pause threshold nothing is polled at all.
    return calls;
  }

  it('costs a few hundred calls instead of tens of thousands', () => {
    const calls = callsOverSixMonths();

    // A fixed 3-minute floor — the first design — would have spent ~87,600.
    expect(calls).toBeLessThan(700);
    expect(calls).toBeGreaterThan(300);
    expect(calls).toBeLessThan((180 * DAY) / (3 * 60_000) / 100);
  });

  it('spends nothing at all once auto-paused', () => {
    const input = { lastAchievementAt: ago(120 * DAY), isWatched: false, now: NOW };
    expect(shouldAutoPause(input, 90)).toBe(true);
  });
});
