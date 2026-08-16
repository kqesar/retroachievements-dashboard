import { describe, expect, it } from 'vitest';
import en from './en.json' with { type: 'json' };
import fr from './fr.json' with { type: 'json' };
import {
  formatNumber,
  formatRelativeTime,
  resolveLocale,
  SUPPORTED_LOCALES,
  translate,
} from './translate.ts';

describe('dictionary integrity', () => {
  it('keeps every locale aligned on the same keys', () => {
    const frKeys = Object.keys(fr).sort();
    const enKeys = Object.keys(en).sort();
    expect(enKeys).toEqual(frKeys);
  });

  it('uses snake_case keys only', () => {
    for (const key of Object.keys(fr)) {
      expect(key).toMatch(/^[a-z0-9]+(_[a-z0-9]+)*$/);
    }
  });

  it('provides both plural variants wherever one exists', () => {
    for (const locale of SUPPORTED_LOCALES) {
      const dictionary = locale === 'fr' ? fr : en;
      const bases = Object.keys(dictionary)
        .filter((key) => key.endsWith('_one'))
        .map((key) => key.slice(0, -'_one'.length));

      for (const base of bases) {
        expect(dictionary, `${locale}: ${base}_other`).toHaveProperty(`${base}_other`);
      }
    }
  });

  it('references only placeholders that the other locale also uses', () => {
    const placeholders = (value: string) =>
      [...value.matchAll(/\{(\w+)\}/g)].map((match) => match[1] ?? '').sort();

    for (const [key, frValue] of Object.entries(fr)) {
      const enValue = (en as Record<string, string>)[key] ?? '';
      expect(placeholders(enValue), `placeholders differ for ${key}`).toEqual(
        placeholders(frValue),
      );
    }
  });
});

describe('translate', () => {
  it('returns the message for the active locale', () => {
    expect(translate('fr', 'health_ok')).toBe('API connectée');
    expect(translate('en', 'health_ok')).toBe('API connected');
  });

  it('interpolates named placeholders', () => {
    expect(translate('fr', 'uptime_seconds', { seconds: 42 })).toBe('En ligne depuis 42 s');
  });

  it('leaves unknown placeholders untouched rather than emptying them', () => {
    expect(translate('fr', 'uptime_seconds', { other: 1 })).toBe('En ligne depuis {seconds} s');
  });

  it('selects the singular variant on count = 1', () => {
    expect(translate('fr', 'missed_achievements', { count: 1 })).toBe(
      '1 succès manqué depuis ta dernière visite',
    );
    expect(translate('en', 'missed_achievements', { count: 1 })).toBe(
      '1 achievement missed since your last visit',
    );
  });

  it('selects the plural variant beyond one', () => {
    expect(translate('fr', 'missed_achievements', { count: 7 })).toBe(
      '7 succès manqués depuis ta dernière visite',
    );
    expect(translate('en', 'missed_achievements', { count: 7 })).toBe(
      '7 achievements missed since your last visit',
    );
  });

  it('applies the locale-specific rule for zero', () => {
    // CLDR: French counts zero as singular, English as plural. A naive
    // `count === 1` check would get French wrong — this is why plural selection
    // goes through Intl.PluralRules.
    expect(translate('fr', 'tracked_accounts', { count: 0 })).toBe('0 compte suivi');
    expect(translate('en', 'tracked_accounts', { count: 0 })).toBe('0 tracked accounts');
  });

  it('surfaces the raw key when a message is missing', () => {
    // @ts-expect-error deliberately unknown key
    expect(translate('fr', 'does_not_exist')).toBe('does_not_exist');
  });
});

describe('resolveLocale', () => {
  it('accepts a bare supported locale', () => {
    expect(resolveLocale('en')).toBe('en');
  });

  it('strips the region subtag', () => {
    expect(resolveLocale('fr-CA')).toBe('fr');
  });

  it('falls back on unsupported or missing input', () => {
    expect(resolveLocale('de-DE')).toBe('fr');
    expect(resolveLocale(undefined)).toBe('fr');
  });
});

describe('formatters', () => {
  it('groups numbers per locale', () => {
    // French uses a narrow no-break space as group separator.
    expect(formatNumber('fr', 12480).replace(/\s/g, ' ')).toBe('12 480');
    expect(formatNumber('en', 12480)).toBe('12,480');
  });

  it('describes recent instants relatively', () => {
    const now = new Date('2026-08-16T12:00:00Z');
    const threeMinutesAgo = new Date('2026-08-16T11:57:00Z');
    expect(formatRelativeTime('en', threeMinutesAgo, now)).toBe('3 minutes ago');
  });

  it('scales up to the largest sensible unit', () => {
    const now = new Date('2026-08-16T12:00:00Z');
    const twoDaysAgo = new Date('2026-08-14T12:00:00Z');
    expect(formatRelativeTime('en', twoDaysAgo, now)).toBe('2 days ago');
  });

  it('uses natural wording when the unit allows it', () => {
    const now = new Date('2026-08-16T12:00:00Z');
    const yesterday = new Date('2026-08-15T12:00:00Z');
    expect(formatRelativeTime('en', yesterday, now)).toBe('yesterday');
  });
});
