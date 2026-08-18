import { z } from 'zod/mini';
import {
  DEFAULT_DIRECTION,
  DEFAULT_FILTERS,
  FILTERABLE_TYPES,
  type IGameFilters,
  MODE_FILTERS,
  SORT_DIRECTIONS,
  SORTS,
  STATUS_FILTERS,
} from './game-filters.ts';

/**
 * The per-game filters, carried in the address bar.
 *
 * Why the URL and not localStorage: a filtered list is something you link,
 * bookmark and reload. "Missables I still have left, rarest first" is an answer
 * worth keeping, and a refresh that silently throws it away is the bug this
 * module exists to fix.
 *
 * ## Why this is validated rather than cast
 *
 * A query string is text the user can edit, and TypeScript is gone by the time
 * it arrives — `params.get('sort') as TSort` asserts, it does not check. The
 * failures are quiet ones: an unknown `sort=` falls through the comparator
 * lookup to `undefined` and throws mid-render, and an unknown `status=` renders
 * an empty list with no explanation on a page the user reached by pasting a
 * link somebody sent them.
 *
 * Every field is therefore wrapped in `z.catch`, which is the shape that fits
 * this boundary: a mangled URL must degrade to the default view, never to an
 * error screen. `zod/mini` costs nothing extra here — the web bundle already
 * carries it through `@ra-dashboard/contracts`.
 */

const KEYS = {
  status: 'status',
  mode: 'mode',
  types: 'types',
  sort: 'sort',
  direction: 'dir',
  search: 'q',
} as const;

type TFilterableType = (typeof FILTERABLE_TYPES)[number];

/** Longer than any real achievement name; a guard against a pathological URL. */
const MAX_SEARCH_LENGTH = 100;

const statusSchema = z.catch(z.enum(STATUS_FILTERS), DEFAULT_FILTERS.status);
const modeSchema = z.catch(z.enum(MODE_FILTERS), DEFAULT_FILTERS.mode);
const sortSchema = z.catch(z.enum(SORTS), DEFAULT_FILTERS.sort);
const directionSchema = z.catch(z.nullable(z.enum(SORT_DIRECTIONS)), null);
const searchSchema = z.catch(z.string().check(z.maxLength(MAX_SEARCH_LENGTH)), '');
const typesSchema = z.catch(z.array(z.enum(FILTERABLE_TYPES)), []);

export function parseGameFilters(params: URLSearchParams): IGameFilters {
  const sort = sortSchema.parse(params.get(KEYS.sort));

  const types = typesSchema.parse(
    (params.get(KEYS.types) ?? '')
      .split(',')
      .filter((value) => value.length > 0)
      // One unknown entry must not discard the valid ones next to it, so the
      // list is cleaned before it is parsed rather than rejected wholesale.
      .filter((value): value is TFilterableType =>
        FILTERABLE_TYPES.includes(value as TFilterableType),
      ),
  );

  return {
    status: statusSchema.parse(params.get(KEYS.status)),
    mode: modeSchema.parse(params.get(KEYS.mode)),
    types,
    sort,
    // No explicit direction means "whatever this sort starts in", so a link
    // that only names the sort still reads the way the UI would show it.
    direction: directionSchema.parse(params.get(KEYS.direction)) ?? DEFAULT_DIRECTION[sort],
    search: searchSchema.parse(params.get(KEYS.search) ?? ''),
  };
}

/**
 * Serialises the filters, omitting everything left at its default.
 *
 * An untouched screen therefore keeps a bare `/player/1/game/2` in the address
 * bar. A URL that spells out six default values is noise to read and noise to
 * share, and it makes the "is anything filtered?" question harder than it is.
 */
export function toSearchParams(filters: IGameFilters): URLSearchParams {
  const params = new URLSearchParams();

  if (filters.status !== DEFAULT_FILTERS.status) params.set(KEYS.status, filters.status);
  if (filters.mode !== DEFAULT_FILTERS.mode) params.set(KEYS.mode, filters.mode);
  if (filters.types.length > 0) params.set(KEYS.types, filters.types.join(','));
  if (filters.sort !== DEFAULT_FILTERS.sort) params.set(KEYS.sort, filters.sort);
  if (filters.direction !== DEFAULT_DIRECTION[filters.sort]) {
    params.set(KEYS.direction, filters.direction);
  }
  if (filters.search.trim().length > 0) params.set(KEYS.search, filters.search.trim());

  return params;
}
