import en from './en.json' with { type: 'json' };
import fr from './fr.json' with { type: 'json' };

export const SUPPORTED_LOCALES = ['fr', 'en'] as const;
export type TLocale = (typeof SUPPORTED_LOCALES)[number];
export const FALLBACK_LOCALE: TLocale = 'fr';

const DICTIONARIES: Record<TLocale, Record<string, string>> = { fr, en };

const PLURAL_SUFFIXES = ['zero', 'one', 'two', 'few', 'many', 'other'] as const;
type TPluralSuffix = (typeof PLURAL_SUFFIXES)[number];

type TRawKey = keyof typeof fr;
type TStripPlural<K extends string> = K extends `${infer Base}_${TPluralSuffix}` ? Base : K;

/** Plural variants collapse to their base key: `foo_one`/`foo_other` -> `foo`. */
export type TTranslationKey = TStripPlural<TRawKey>;

export type TValues = Record<string, string | number>;

const pluralRulesCache = new Map<TLocale, Intl.PluralRules>();

function pluralRulesFor(locale: TLocale): Intl.PluralRules {
  let rules = pluralRulesCache.get(locale);
  if (!rules) {
    rules = new Intl.PluralRules(locale);
    pluralRulesCache.set(locale, rules);
  }
  return rules;
}

function interpolate(template: string, values: TValues | undefined): string {
  if (!values) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in values ? String(values[name]) : match,
  );
}

/**
 * Resolves a message, honouring plural variants when `values.count` is given.
 *
 * Plural selection goes through Intl.PluralRules, so locales with richer
 * categories than French/English (Russian's few/many, Arabic's zero/two) work
 * by adding the matching `key_<category>` entries — no code change needed.
 */
export function translate(locale: TLocale, key: TTranslationKey, values?: TValues): string {
  const template = lookup(locale, key, values) ?? lookup(FALLBACK_LOCALE, key, values);
  // Surfacing the raw key beats rendering an empty string when a message is missing.
  if (template === undefined) return key;
  return interpolate(template, values);
}

function lookup(locale: TLocale, key: string, values?: TValues): string | undefined {
  const dictionary = DICTIONARIES[locale];

  const count = values?.count;
  if (typeof count === 'number') {
    const category = pluralRulesFor(locale).select(count);
    const pluralised = dictionary[`${key}_${category}`] ?? dictionary[`${key}_other`];
    if (pluralised !== undefined) return pluralised;
  }

  return dictionary[key];
}

export function formatNumber(locale: TLocale, value: number): string {
  return new Intl.NumberFormat(locale).format(value);
}

export function formatDateTime(locale: TLocale, date: Date): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

const RELATIVE_THRESHOLDS: ReadonlyArray<[Intl.RelativeTimeFormatUnit, number]> = [
  ['second', 60],
  ['minute', 60],
  ['hour', 24],
  ['day', 7],
  ['week', 4.34524],
  ['month', 12],
  ['year', Number.POSITIVE_INFINITY],
];

/** "il y a 3 minutes" / "3 minutes ago", picking the largest sensible unit. */
export function formatRelativeTime(locale: TLocale, date: Date, now: Date = new Date()): string {
  let delta = (date.getTime() - now.getTime()) / 1000;

  for (const [unit, limit] of RELATIVE_THRESHOLDS) {
    if (Math.abs(delta) < limit) {
      return new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(
        Math.round(delta),
        unit,
      );
    }
    delta /= limit;
  }

  return formatDateTime(locale, date);
}

export function resolveLocale(candidate: string | undefined): TLocale {
  const base = candidate?.split('-')[0];
  return SUPPORTED_LOCALES.includes(base as TLocale) ? (base as TLocale) : FALLBACK_LOCALE;
}
