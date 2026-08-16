import { hash, verify } from '@node-rs/argon2';

export const MIN_PASSWORD_LENGTH = 12;

/**
 * `Algorithm.Argon2id` from @node-rs/argon2 is an ambient const enum, which
 * cannot be imported under `verbatimModuleSyntax` — the very hazard our
 * TypeScript convention avoids enums for. The numeric value is inlined instead;
 * password.spec.ts asserts the produced hash really starts with `$argon2id$`,
 * so a wrong constant fails the build rather than silently weakening hashing.
 */
const ALGORITHM_ARGON2ID = 2;

/**
 * OWASP baseline for Argon2id. `memoryCost` is in KiB, so this asks for 19 MiB
 * per hash — that memory-hardness is the whole point, since it denies GPUs the
 * massive parallelism that makes bcrypt crackable.
 *
 * On a 1 vCore VPS these cost real CPU, which is a second reason the login
 * route is rate-limited: it protects the box as much as the accounts.
 */
const ARGON2_OPTIONS = {
  algorithm: ALGORITHM_ARGON2ID,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
} as const;

export function hashPassword(plain: string): Promise<string> {
  return hash(plain, ARGON2_OPTIONS);
}

/**
 * The stored hash is self-describing (`$argon2id$v=19$m=...,t=...,p=...$salt$digest`),
 * so parameters are read back from it. Raising the cost later therefore keeps
 * existing accounts working: they re-hash on their next successful login.
 */
export async function verifyPassword(storedHash: string, plain: string): Promise<boolean> {
  try {
    return await verify(storedHash, plain);
  } catch {
    // Malformed hash in the database — treat as a failed login, never a crash.
    return false;
  }
}

/** True when `storedHash` was produced with weaker parameters than we now use. */
export function needsRehash(storedHash: string): boolean {
  const match = storedHash.match(/\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$/);
  if (!match) return true;

  const [, memory, time, parallelism] = match;
  return (
    Number(memory) < ARGON2_OPTIONS.memoryCost ||
    Number(time) < ARGON2_OPTIONS.timeCost ||
    Number(parallelism) !== ARGON2_OPTIONS.parallelism
  );
}

export function validatePasswordStrength(plain: string): string | null {
  if (plain.length < MIN_PASSWORD_LENGTH) {
    return `Password must be at least ${MIN_PASSWORD_LENGTH} characters`;
  }
  return null;
}
