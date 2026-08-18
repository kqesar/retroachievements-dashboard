import { describe, expect, it } from 'vitest';
import { DEFAULT_FILTERS, type IGameFilters } from './game-filters.ts';
import { parseGameFilters, toSearchParams } from './game-filters-query.ts';

const parse = (query: string): IGameFilters => parseGameFilters(new URLSearchParams(query));

describe('parseGameFilters', () => {
  it('returns the defaults for an empty query', () => {
    expect(parse('')).toEqual(DEFAULT_FILTERS);
  });

  it('reads every field', () => {
    expect(
      parse('status=locked&mode=hardcore&types=missable,progression&sort=rarity&dir=desc&q=boss'),
    ).toEqual({
      status: 'locked',
      mode: 'hardcore',
      types: ['missable', 'progression'],
      sort: 'rarity',
      direction: 'desc',
      search: 'boss',
    });
  });

  it("defaults the direction to the sort's own starting direction", () => {
    // A link that only names the sort must read the way the UI would show it.
    expect(parse('sort=points').direction).toBe('desc');
    expect(parse('sort=rarity').direction).toBe('asc');
  });

  it('degrades unknown values to the defaults instead of throwing', () => {
    // A hand-edited or truncated URL is untrusted input; the screen it lands on
    // must still render.
    const filters = parse('status=bogus&mode=%00&sort=nope&dir=sideways');
    expect(filters.status).toBe('all');
    expect(filters.mode).toBe('all');
    expect(filters.sort).toBe('default');
    expect(filters.direction).toBe('asc');
  });

  it('keeps the valid types next to an unknown one', () => {
    expect(parse('types=missable,dragons,win_condition').types).toEqual([
      'missable',
      'win_condition',
    ]);
  });

  it('drops a pathologically long search term', () => {
    expect(parse(`q=${'a'.repeat(500)}`).search).toBe('');
  });
});

describe('toSearchParams', () => {
  it('emits nothing for the default view', () => {
    expect(toSearchParams(DEFAULT_FILTERS).toString()).toBe('');
  });

  it('omits a direction that is the sort default, and keeps one that is not', () => {
    expect(
      toSearchParams({ ...DEFAULT_FILTERS, sort: 'points', direction: 'desc' }).get('dir'),
    ).toBeNull();
    expect(
      toSearchParams({ ...DEFAULT_FILTERS, sort: 'points', direction: 'asc' }).get('dir'),
    ).toBe('asc');
  });

  it('trims the search term', () => {
    expect(toSearchParams({ ...DEFAULT_FILTERS, search: '  boss  ' }).get('q')).toBe('boss');
    expect(toSearchParams({ ...DEFAULT_FILTERS, search: '   ' }).get('q')).toBeNull();
  });

  it('round-trips a fully specified view', () => {
    const filters: IGameFilters = {
      status: 'earned',
      mode: 'softcore',
      types: ['progression'],
      sort: 'retropoints',
      direction: 'asc',
      search: 'sword',
    };
    expect(parseGameFilters(toSearchParams(filters))).toEqual(filters);
  });
});
