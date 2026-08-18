import type { IGameAchievement, TAchievementType } from '../api/endpoints.ts';

/**
 * Filtering and sorting for the per-game achievement list.
 *
 * Kept out of the component because the ordering rule here is the load-bearing
 * one: the list must never reorder itself when an achievement unlocks, or the
 * reader's viewport moves under them. Sorting therefore depends only on values
 * the unlock does not change — with `earned` as the deliberate exception, which
 * the user has to select.
 */

export type TStatusFilter = 'all' | 'earned' | 'locked';
export type TModeFilter = 'all' | 'hardcore' | 'softcore';
export type TSort = 'default' | 'points' | 'retropoints' | 'rarity' | 'earned';
export type TSortDirection = 'asc' | 'desc';

export const STATUS_FILTERS = ['all', 'earned', 'locked'] as const;
export const MODE_FILTERS = ['all', 'hardcore', 'softcore'] as const;
export const SORTS = ['default', 'points', 'retropoints', 'rarity', 'earned'] as const;
export const SORT_DIRECTIONS = ['asc', 'desc'] as const;

export interface IGameFilters {
  status: TStatusFilter;
  mode: TModeFilter;
  /** Empty means "every type"; otherwise only the selected ones are kept. */
  types: TAchievementType[];
  sort: TSort;
  direction: TSortDirection;
  /** Free-text match on title and description; empty means "no text filter". */
  search: string;
}

/**
 * The direction each sort starts in — the one that is useful rather than the
 * one that is alphabetically first.
 *
 * Nobody opens a points sort wanting the cheapest achievement at the top, and
 * "rarest first" is an *ascending* share of players, so a single global default
 * would be wrong for half the columns. Changing the sort resets the direction
 * to this; the toggle then overrides it.
 */
export const DEFAULT_DIRECTION: Record<TSort, TSortDirection> = {
  default: 'asc',
  points: 'desc',
  retropoints: 'desc',
  rarity: 'asc',
  earned: 'desc',
};

export const DEFAULT_FILTERS: IGameFilters = {
  status: 'all',
  mode: 'all',
  types: [],
  sort: 'default',
  direction: DEFAULT_DIRECTION.default,
  search: '',
};

/** The three RetroAchievements categories a player can filter on. */
export const FILTERABLE_TYPES = ['missable', 'progression', 'win_condition'] as const;

/** True when nothing is narrowed or reordered — used to hide the reset control. */
export function isPristine(filters: IGameFilters): boolean {
  return (
    filters.status === DEFAULT_FILTERS.status &&
    filters.mode === DEFAULT_FILTERS.mode &&
    filters.sort === DEFAULT_FILTERS.sort &&
    filters.direction === DEFAULT_FILTERS.direction &&
    filters.search.trim() === '' &&
    filters.types.length === 0
  );
}

export function isEarned(achievement: IGameAchievement, mode: TModeFilter): boolean {
  if (mode === 'hardcore') return achievement.earnedHardcoreAt !== null;
  if (mode === 'softcore') return achievement.earnedAt !== null;
  return achievement.earnedAt !== null || achievement.earnedHardcoreAt !== null;
}

/** Earliest unlock across both modes, or null while still locked. */
export function earnedAt(achievement: IGameAchievement): number | null {
  const stamps = [achievement.earnedAt, achievement.earnedHardcoreAt].filter(
    (value): value is number => value !== null,
  );
  return stamps.length > 0 ? Math.min(...stamps) : null;
}

/** Both player counts for a game, so rarity can follow the selected mode. */
export interface IPlayerCounts {
  casual: number;
  hardcore: number;
}

/**
 * Share of players holding this achievement, as a 0-1 fraction.
 *
 * Follows the mode filter, because the two figures are genuinely different
 * claims: an achievement 60% of players have earned casually may sit at 8% in
 * hardcore, and only the second number means anything to someone playing that
 * way. `all` and `softcore` both read the casual counts, which is what
 * RetroAchievements' own totals include.
 *
 * Returns null rather than 0 when the player count is unknown: "nobody has it"
 * and "we cannot tell" are different claims, and only the second should hide
 * the figure.
 */
export function rarity(
  achievement: IGameAchievement,
  players: IPlayerCounts,
  mode: TModeFilter = 'all',
): number | null {
  const [awarded, total] =
    mode === 'hardcore'
      ? [achievement.numAwardedHardcore, players.hardcore]
      : [achievement.numAwarded, players.casual];

  if (total <= 0) return null;
  return Math.min(1, awarded / total);
}

/**
 * Folds case and accents so a search matches what the user typed rather than
 * what the ROM hacker typed. Without the `NFD` pass, "resurrection" misses
 * "Résurrection" — a real problem on French and Japanese-romanised sets.
 */
function fold(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase();
}

export function applyFilters(
  achievements: readonly IGameAchievement[],
  filters: IGameFilters,
  players: IPlayerCounts,
): IGameAchievement[] {
  // Folded once here, never per row: this runs on every keystroke, on a list
  // that routinely holds a few hundred achievements.
  const needle = fold(filters.search.trim());

  const kept = achievements.filter((achievement) => {
    if (filters.types.length > 0 && !filters.types.includes(achievement.type)) return false;

    if (
      needle.length > 0 &&
      !fold(achievement.title).includes(needle) &&
      !fold(achievement.description).includes(needle)
    ) {
      return false;
    }

    if (filters.status === 'earned') return isEarned(achievement, filters.mode);
    if (filters.status === 'locked') return !isEarned(achievement, filters.mode);

    // "All" still honours the mode: asking for hardcore means hardcore
    // progress, not the whole set with a hardcore tint.
    if (filters.mode !== 'all') {
      return isEarned(achievement, filters.mode) || !isEarned(achievement, 'all');
    }
    return true;
  });

  return sort(kept, filters, players);
}

type TComparator = (a: IGameAchievement, b: IGameAchievement) => number;

/**
 * `displayOrder` is RetroAchievements' own sequence and is the default for a
 * reason: it is the only order that is stable across an unlock. It is also the
 * tie-break of every other comparator, which is what makes them *total* — an
 * order that leaves ties unresolved lets rows swap on any re-render.
 */
const byDisplayOrder: TComparator = (a, b) =>
  a.displayOrder - b.displayOrder || a.achievementId - b.achievementId;

/**
 * The one order an unlock does change, which is why it is opt-in.
 *
 * Written out rather than folded into an arithmetic expression because locked
 * rows have no date: subtracting two infinities to stand in for them yields
 * `NaN`, which a `||` chain then swallows into the tie-break by accident.
 * Locked rows gather at the ascending end.
 */
const byEarnedAt: TComparator = (a, b) => {
  const [left, right] = [earnedAt(a), earnedAt(b)];
  if (left === right) return 0;
  if (left === null) return -1;
  if (right === null) return 1;
  return left - right;
};

function sort(
  achievements: IGameAchievement[],
  filters: IGameFilters,
  players: IPlayerCounts,
): IGameAchievement[] {
  /*
   * Each comparator below ranks on its own field *ascending only*, and returns
   * 0 on a tie. Direction is one sign flip applied to that result; writing each
   * ordering once is the only way "descending" cannot drift out of step with
   * "ascending" as sorts are added.
   *
   * The `byDisplayOrder` tie-break sits *outside* the flip on purpose. It makes
   * the comparator total either way round — a partial one lets equal rows swap
   * on any re-render — while keeping equally-ranked achievements in
   * RetroAchievements' own sequence rather than mirroring it whenever the user
   * reverses the column.
   */
  const ascending: Record<TSort, TComparator> = {
    default: byDisplayOrder,
    points: (a, b) => a.points - b.points,
    retropoints: (a, b) => a.trueRatio - b.trueRatio,
    // Ascending share of players *is* "rarest first", which is why `rarity`
    // starts in `asc` rather than `desc`. Unknown rarity ranks as common (1) so
    // a game with no player count does not fake a set of ultra-rare rows.
    rarity: (a, b) =>
      (rarity(a, players, filters.mode) ?? 1) - (rarity(b, players, filters.mode) ?? 1),
    earned: byEarnedAt,
  };

  const compare = ascending[filters.sort];
  const sign = filters.direction === 'desc' ? -1 : 1;

  return [...achievements].sort((a, b) => sign * compare(a, b) || byDisplayOrder(a, b));
}

export interface IGameTotals {
  earned: number;
  total: number;
  percent: number;
  pointsEarned: number;
  pointsTotal: number;
  /** RetroAchievements' difficulty-weighted points, the "white" figure. */
  retroPointsEarned: number;
  retroPointsTotal: number;
  /** The figure a completionist actually watches. */
  missablesLeft: number;
}

/** Header figures, always computed on the whole set — never on the filtered view. */
export function summarise(
  achievements: readonly IGameAchievement[],
  mode: TModeFilter,
): IGameTotals {
  let earned = 0;
  let pointsEarned = 0;
  let pointsTotal = 0;
  let retroPointsEarned = 0;
  let retroPointsTotal = 0;
  let missablesLeft = 0;

  for (const achievement of achievements) {
    pointsTotal += achievement.points;
    retroPointsTotal += achievement.trueRatio;
    if (isEarned(achievement, mode)) {
      earned += 1;
      pointsEarned += achievement.points;
      retroPointsEarned += achievement.trueRatio;
    } else if (achievement.type === 'missable') {
      missablesLeft += 1;
    }
  }

  const total = achievements.length;
  return {
    earned,
    total,
    percent: total > 0 ? Math.round((earned / total) * 100) : 0,
    pointsEarned,
    pointsTotal,
    retroPointsEarned,
    retroPointsTotal,
    missablesLeft,
  };
}
