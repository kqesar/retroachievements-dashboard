import {
  FALLBACK_LOCALE,
  formatDateTime,
  formatNumber,
  formatRelativeTime,
  resolveLocale,
  type TLocale,
  type TTranslationKey,
  type TValues,
  translate,
} from './translate.ts';

export { SUPPORTED_LOCALES, type TLocale, type TTranslationKey } from './translate.ts';

const STORAGE_KEY = 'ra-dashboard.locale';

function initialLocale(): TLocale {
  const stored = globalThis.localStorage?.getItem(STORAGE_KEY);
  if (stored) return resolveLocale(stored);
  return resolveLocale(globalThis.navigator?.language);
}

let current = $state<TLocale>(FALLBACK_LOCALE);

/**
 * "Now" for relative times, refreshed on a timer. Without a reactive clock a
 * label such as "1 second ago" is rendered once and then never updated, which
 * on a dashboard left open all evening is simply wrong.
 */
const CLOCK_REFRESH_MS = 10_000;
let clock = $state(Date.now());

export function setupI18n(): void {
  current = initialLocale();
  document.documentElement.lang = current;
  setInterval(() => {
    clock = Date.now();
  }, CLOCK_REFRESH_MS);
}

export function getLocale(): TLocale {
  return current;
}

export function setLocale(next: TLocale): void {
  current = next;
  document.documentElement.lang = next;
  globalThis.localStorage?.setItem(STORAGE_KEY, next);
}

/**
 * Reading `current` (a rune) inside a component template registers the
 * dependency, so every translated string re-renders on locale change.
 */
export function t(key: TTranslationKey, values?: TValues): string {
  return translate(current, key, values);
}

export function n(value: number): string {
  return formatNumber(current, value);
}

export function dt(date: Date): string {
  return formatDateTime(current, date);
}

export function rt(date: Date, now?: Date): string {
  // Reading `clock` is what subscribes the caller to the timer; the value used
  // is the real current time, so a just-arrived event never reads as "in 3 seconds".
  void clock;
  return formatRelativeTime(current, date, now);
}
