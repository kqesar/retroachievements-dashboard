import { describe, expect, it } from 'vitest';
import { type ICandidateKey, isStranded, selectKey } from './key-pool.ts';

const valid = (id: number, isOwner = false): ICandidateKey => ({
  dashboardUserId: id,
  isOwner,
  status: 'valid',
});
const invalid = (id: number, isOwner = false): ICandidateKey => ({
  dashboardUserId: id,
  isOwner,
  status: 'invalid',
});

describe('selectKey', () => {
  it('prefers the owner of the account', () => {
    const chosen = selectKey([valid(1), valid(2, true), valid(3)], 0);
    expect(chosen?.dashboardUserId).toBe(2);
  });

  it('falls back to a subscriber when the owner key is rejected', () => {
    const chosen = selectKey([invalid(2, true), valid(7)], 0);
    expect(chosen?.dashboardUserId).toBe(7);
  });

  it('spreads load round-robin between subscribers', () => {
    const pool = [valid(1), valid(2), valid(3)];
    const picks = [0, 1, 2, 3].map((n) => selectKey(pool, n)?.dashboardUserId);
    expect(picks).toEqual([1, 2, 3, 1]);
  });

  it('ignores invalid and missing keys', () => {
    const chosen = selectKey(
      [invalid(1), { dashboardUserId: 2, isOwner: false, status: 'missing' }, valid(3)],
      0,
    );
    expect(chosen?.dashboardUserId).toBe(3);
  });

  it('returns null when every key is unusable', () => {
    // No system-wide fallback by design: the account stops being polled and its
    // subscribers are told, rather than a third party silently paying for it.
    expect(selectKey([invalid(1), invalid(2)], 0)).toBeNull();
  });

  it('returns null for an account nobody follows', () => {
    expect(selectKey([], 0)).toBeNull();
  });

  it('handles a negative rotation counter', () => {
    expect(selectKey([valid(1), valid(2)], -3)).not.toBeNull();
  });
});

describe('isStranded', () => {
  it('flags an account whose every key was rejected', () => {
    expect(isStranded([invalid(1), invalid(2)])).toBe(true);
  });

  it('does not flag one with a usable key left', () => {
    expect(isStranded([invalid(1), valid(2)])).toBe(false);
  });

  it('does not flag an unfollowed account, which is simply idle', () => {
    expect(isStranded([])).toBe(false);
  });
});
