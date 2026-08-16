import { describe, expect, it } from 'vitest';
import {
  hashPassword,
  MIN_PASSWORD_LENGTH,
  needsRehash,
  validatePasswordStrength,
  verifyPassword,
} from './password.ts';

describe('hashPassword', () => {
  it('produces a self-describing argon2id hash with the OWASP parameters', async () => {
    const hash = await hashPassword('correct-horse-battery-staple');
    expect(hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
  });

  it('salts each hash, so identical passwords never collide', async () => {
    const [a, b] = await Promise.all([
      hashPassword('same-password'),
      hashPassword('same-password'),
    ]);
    expect(a).not.toBe(b);
  });
});

describe('verifyPassword', () => {
  it('accepts the original password', async () => {
    const hash = await hashPassword('correct-horse-battery-staple');
    await expect(verifyPassword(hash, 'correct-horse-battery-staple')).resolves.toBe(true);
  });

  it('rejects a wrong password', async () => {
    const hash = await hashPassword('correct-horse-battery-staple');
    await expect(verifyPassword(hash, 'Correct-horse-battery-staple')).resolves.toBe(false);
  });

  it('rejects rather than throws on a corrupted stored hash', async () => {
    await expect(verifyPassword('not-a-hash', 'anything')).resolves.toBe(false);
    await expect(verifyPassword('', 'anything')).resolves.toBe(false);
  });
});

describe('needsRehash', () => {
  it('leaves hashes at the current cost alone', async () => {
    const hash = await hashPassword('correct-horse-battery-staple');
    expect(needsRehash(hash)).toBe(false);
  });

  it('flags a hash produced with less memory', () => {
    expect(needsRehash('$argon2id$v=19$m=4096,t=2,p=1$c2FsdA$ZGlnZXN0')).toBe(true);
  });

  it('flags a hash produced with fewer iterations', () => {
    expect(needsRehash('$argon2id$v=19$m=19456,t=1,p=1$c2FsdA$ZGlnZXN0')).toBe(true);
  });

  it('flags anything unparseable, including a bcrypt hash', () => {
    expect(needsRehash('$2b$12$abcdefghijklmnopqrstuv')).toBe(true);
    expect(needsRehash('')).toBe(true);
  });
});

describe('validatePasswordStrength', () => {
  it('accepts a password at the minimum length', () => {
    expect(validatePasswordStrength('a'.repeat(MIN_PASSWORD_LENGTH))).toBeNull();
  });

  it('rejects anything shorter', () => {
    expect(validatePasswordStrength('a'.repeat(MIN_PASSWORD_LENGTH - 1))).toContain(
      String(MIN_PASSWORD_LENGTH),
    );
  });
});
