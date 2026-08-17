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
export type TSort = 'default' | 'points' | 'rarity' | 'earned';

export interface IGameFilters {
  status: TStatusFilter;
  mode: TModeFilter;
  /** Empty means "every type"; otherwise only the selected ones are kept. */
  types: TAchievementType[];
  sort: TSort;
}

export const DEFAULT_FILTERS: IGameFilters = {
  status: 'all',
  mode: 'all',
  types: [],
  sort: 'default',
};

/** The three RetroAchievements categories a player can filter on. */
export const FILTERABLE_TYPES = ['missable', 'progression', 'win_condition'] as const;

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

/**
 * Share of players holding this achievement, as a 0-1 fraction.
 *
 * Returns null rather than 0 when the player count is unknown: "nobody has it"
 * and "we cannot tell" are different claims, and only the second should hide
 * the figure.
 */
export function rarity(achievement: IGameAchievement, totalPlayers: number): number | null {
  if (totalPlayers <= 0) return null;
  return Math.min(1, achievement.numAwarded / totalPlayers);
}

export function applyFilters(
  achievements: readonly IGameAchievement[],
  filters: IGameFilters,
  totalPlayers: number,
): IGameAchievement[] {
  const kept = achievements.filter((achievement) => {
    if (filters.types.length > 0 && !filters.types.includes(achievement.type)) return false;

    if (filters.status === 'earned') return isEarned(achievement, filters.mode);
    if (filters.status === 'locked') return !isEarned(achievement, filters.mode);

    // "All" still honours the mode: asking for hardcore means hardcore
    // progress, not the whole set with a hardcore tint.
    if (filters.mode !== 'all') {
      return isEarned(achievement, filters.mode) || !isEarned(achievement, 'all');
    }
    return true;
  });

  return sort(kept, filters.sort, totalPlayers);
}

function sort(
  achievements: IGameAchievement[],
  order: TSort,
  totalPlayers: number,
): IGameAchievement[] {
  // `displayOrder` is RetroAchievements' own sequence and is the default for a
  // reason: it is the only order that is stable across an unlock.
  const byDisplayOrder = (a: IGameAchievement, b: IGameAchievement) =>
    a.displayOrder - b.displayOrder || a.achievementId - b.achievementId;

  const sorted = [...achievements];

  switch (order) {
    case 'points':
      return sorted.sort((a, b) => b.points - a.points || byDisplayOrder(a, b));
    case 'rarity':
      // Rarest first. Ties fall back to display order so the result is total —
      // an unstable comparator would let rows swap on every re-render.
      return sorted.sort(
        (a, b) =>
          (rarity(a, totalPlayers) ?? 1) - (rarity(b, totalPlayers) ?? 1) || byDisplayOrder(a, b),
      );
    case 'earned':
      // The one order an unlock does change, which is why it is opt-in.
      return sorted.sort(
        (a, b) =>
          (earnedAt(b) ?? Number.NEGATIVE_INFINITY) - (earnedAt(a) ?? Number.NEGATIVE_INFINITY) ||
          byDisplayOrder(a, b),
      );
    default:
      return sorted.sort(byDisplayOrder);
  }
}

export interface IGameTotals {
  earned: number;
  total: number;
  percent: number;
  pointsEarned: number;
  pointsTotal: number;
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
  let missablesLeft = 0;

  for (const achievement of achievements) {
    pointsTotal += achievement.points;
    if (isEarned(achievement, mode)) {
      earned += 1;
      pointsEarned += achievement.points;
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
    missablesLeft,
  };
}
