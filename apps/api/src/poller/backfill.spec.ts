import { describe, expect, it } from 'vitest';
import { planBackfill } from './backfill.ts';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 7, 16, 12, 0, 0);

const OPTIONS = { seedWindowDays: 30, backfillChunkDays: 30, backfillMaxChunks: 48 };

describe('seeding a newly tracked account', () => {
  it('is flagged as a seed so no notification fires', () => {
    const plan = planBackfill(null, NOW, OPTIONS);
    expect(plan.isSeed).toBe(true);
  });

  it('looks back only the seed window', () => {
    const plan = planBackfill(null, NOW, OPTIONS);
    const first = plan.windows[0];
    expect(first).toBeDefined();
    expect(NOW - (first?.from.getTime() ?? 0)).toBeCloseTo(30 * DAY, -3);
  });
});

describe('filling a gap on a known account', () => {
  it('is not a seed, so unlocks are surfaced', () => {
    expect(planBackfill(NOW - 2 * DAY, NOW, OPTIONS).isSeed).toBe(false);
  });

  it('covers a six-month absence without truncating', () => {
    // The bug this guards against: an early draft capped the look-back at 7
    // days, which would silently drop six months of history on return.
    const plan = planBackfill(NOW - 180 * DAY, NOW, OPTIONS);

    expect(plan.truncated).toBe(false);
    expect(plan.windows.length).toBe(7);

    const earliest = plan.windows[0]?.from.getTime() ?? 0;
    const latest = plan.windows.at(-1)?.to.getTime() ?? 0;
    expect(NOW - earliest).toBeGreaterThanOrEqual(180 * DAY);
    expect(latest).toBe(NOW);
  });

  it('produces contiguous windows with no hole between them', () => {
    const plan = planBackfill(NOW - 100 * DAY, NOW, OPTIONS);
    for (let i = 1; i < plan.windows.length; i += 1) {
      expect(plan.windows[i]?.from.getTime()).toBe(plan.windows[i - 1]?.to.getTime());
    }
  });

  it('overlaps slightly behind the last known achievement', () => {
    // Deliberate: clock skew must not open a hole. The UNIQUE constraint on
    // achievements makes the resulting duplicates free.
    const lastAt = NOW - DAY;
    const plan = planBackfill(lastAt, NOW, OPTIONS);
    expect(plan.windows[0]?.from.getTime()).toBeLessThan(lastAt);
  });

  it('returns nothing when already up to date', () => {
    expect(planBackfill(NOW + DAY, NOW, OPTIONS).windows).toEqual([]);
  });

  it('clips and reports truncation past the chunk ceiling', () => {
    const plan = planBackfill(NOW - 3000 * DAY, NOW, { ...OPTIONS, backfillMaxChunks: 5 });
    expect(plan.windows).toHaveLength(5);
    expect(plan.truncated).toBe(true);
  });

  it('emits a single window for a short gap', () => {
    expect(planBackfill(NOW - 60_000, NOW, OPTIONS).windows).toHaveLength(1);
  });
});
