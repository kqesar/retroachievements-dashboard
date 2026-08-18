import { describe, expect, it } from 'vitest';
import { unlockKey } from './unlock-key.ts';

describe('unlockKey', () => {
  it('is stable for the same unlock', () => {
    const identity = { accountId: 7, achievementId: 4242, hardcore: true };
    expect(unlockKey(identity)).toBe(unlockKey({ ...identity }));
  });

  it('separates the two modes of the same achievement', () => {
    // The database stores them as two rows; the feed must treat them as two
    // entries, or unlocking hardcore would silently replace the softcore line.
    expect(unlockKey({ accountId: 7, achievementId: 4242, hardcore: true })).not.toBe(
      unlockKey({ accountId: 7, achievementId: 4242, hardcore: false }),
    );
  });

  it('separates two players on the same achievement', () => {
    expect(unlockKey({ accountId: 7, achievementId: 4242, hardcore: true })).not.toBe(
      unlockKey({ accountId: 8, achievementId: 4242, hardcore: true }),
    );
  });

  it('can never equal a bare row id from either table', () => {
    /*
     * The regression this module exists for. The feed used to key on a number
     * that was an `achievements.id` for snapshot entries and an `events.id` for
     * live ones — two unrelated sequences. When they crossed, Svelte threw
     * `each_key_duplicate` and the live feed stopped rendering while the rest of
     * the dashboard carried on. A key that is never a bare number cannot
     * collide with either sequence, whatever they hold.
     */
    const key = unlockKey({ accountId: 1, achievementId: 272, hardcore: true });

    expect(key).not.toBe('272');
    expect(Number.isNaN(Number(key))).toBe(true);
  });

  it('cannot collide across the account/achievement boundary', () => {
    // A naive `${accountId}${achievementId}` would make (1, 23) and (12, 3)
    // the same key; the separator is what rules that out.
    expect(unlockKey({ accountId: 1, achievementId: 23, hardcore: false })).not.toBe(
      unlockKey({ accountId: 12, achievementId: 3, hardcore: false }),
    );
  });
});
