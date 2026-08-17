import { describe, expect, it } from 'vitest';
import { filterByOwnership, resolveTickerFilter } from './ticker-filter.ts';

const entries = [
  { accountId: 1, title: 'Master Sword' },
  { accountId: 2, title: 'Varia Suit' },
  { accountId: 1, title: 'Frog Power' },
];

describe('resolveTickerFilter', () => {
  it('accepts the three known filters', () => {
    expect(resolveTickerFilter('all')).toBe('all');
    expect(resolveTickerFilter('mine')).toBe('mine');
    expect(resolveTickerFilter('others')).toBe('others');
  });

  it('falls back to "all" on anything else', () => {
    // localStorage is user-writable and outlives deploys, so a stale or forged
    // value must degrade rather than render an empty feed.
    expect(resolveTickerFilter('mine ')).toBe('all');
    expect(resolveTickerFilter('{"x":1}')).toBe('all');
    expect(resolveTickerFilter(null)).toBe('all');
    expect(resolveTickerFilter(undefined)).toBe('all');
  });
});

describe('filterByOwnership', () => {
  it('keeps only the primary account for "mine"', () => {
    expect(filterByOwnership(entries, 'mine', 1).map((e) => e.title)).toEqual([
      'Master Sword',
      'Frog Power',
    ]);
  });

  it('drops the primary account for "others"', () => {
    expect(filterByOwnership(entries, 'others', 1).map((e) => e.title)).toEqual(['Varia Suit']);
  });

  it('returns everything for "all"', () => {
    expect(filterByOwnership(entries, 'all', 1)).toHaveLength(3);
  });

  it('returns everything when no primary account is known', () => {
    // Before the snapshot lands, or for a user who follows other players
    // without having linked their own account: nothing can be claimed as
    // "mine", so hiding the feed would look like data loss.
    expect(filterByOwnership(entries, 'mine', null)).toHaveLength(3);
    expect(filterByOwnership(entries, 'others', null)).toHaveLength(3);
  });

  it('does not mutate the input', () => {
    const source = [...entries];
    filterByOwnership(source, 'mine', 1);
    expect(source).toEqual(entries);
  });
});
