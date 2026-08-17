/**
 * Splitting the live feed between "my unlocks" and everyone else's.
 *
 * The dashboard tracks several RetroAchievements accounts, but exactly one of
 * them is the viewer's own: `subscriptions.is_primary`, surfaced as
 * `IPlayerCard.isPrimary`. That flag is the only thing needed to tell the two
 * apart, which is why this stays entirely client-side — no API change.
 */

export const TICKER_FILTERS = ['all', 'mine', 'others'] as const;
export type TTickerFilter = (typeof TICKER_FILTERS)[number];

const STORAGE_KEY = 'ra-dashboard.ticker-filter';
const FALLBACK: TTickerFilter = 'all';

/**
 * localStorage is user-writable and survives across deploys, so a stored value
 * is untrusted input: an unknown string must degrade to "all" rather than
 * render an empty feed. Same whitelist-with-fallback shape as `resolveLocale`
 * in `lib/i18n/translate.ts` — a schema library would be disproportionate for a
 * three-value enum, and the web bundle carries no validator today.
 */
export function resolveTickerFilter(candidate: string | null | undefined): TTickerFilter {
  return TICKER_FILTERS.includes(candidate as TTickerFilter)
    ? (candidate as TTickerFilter)
    : FALLBACK;
}

export function readTickerFilter(): TTickerFilter {
  return resolveTickerFilter(globalThis.localStorage?.getItem(STORAGE_KEY));
}

export function writeTickerFilter(filter: TTickerFilter): void {
  globalThis.localStorage?.setItem(STORAGE_KEY, filter);
}

/**
 * Filters feed entries by ownership.
 *
 * `primaryAccountId` is null until the snapshot lands, and stays null for a
 * user who follows other players without having linked their own account. In
 * both cases nothing can be claimed as "mine", so the unfiltered list is the
 * only honest answer — silently showing an empty feed would read as data loss.
 */
export function filterByOwnership<T extends { accountId: number }>(
  entries: readonly T[],
  filter: TTickerFilter,
  primaryAccountId: number | null,
): T[] {
  if (filter === 'all' || primaryAccountId === null) return [...entries];

  return entries.filter((entry) =>
    filter === 'mine' ? entry.accountId === primaryAccountId : entry.accountId !== primaryAccountId,
  );
}
