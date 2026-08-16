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

export function setupI18n(): void {
  current = initialLocale();
  document.documentElement.lang = current;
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
  return formatRelativeTime(current, date, now);
}
