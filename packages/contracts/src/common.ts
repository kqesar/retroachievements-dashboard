import { z } from 'zod/mini';

/**
 * Shared building blocks.
 *
 * **Why `zod/mini` and not `zod`.** These schemas are compiled into the browser
 * bundle, and the classic builder API keeps every method reachable from every
 * schema, so a bundler cannot drop what goes unused. Written against the full
 * import, the schemas below doubled the web entry chunk. The mini entry point
 * is the same engine with a tree-shakable surface: constraints are standalone
 * functions (`z.minLength(1)`) instead of chained methods (`.min(1)`), and
 * wrappers are applied outside-in (`z.nullable(x)` rather than `x.nullable()`).
 * More verbose to write, materially smaller to ship.
 *
 * Two rules govern how strict a schema here should be:
 *
 * - **Request bodies** carry the tight constraints. They guard the server
 *   against arbitrary input, and the front gets the same rules for free.
 * - **Response payloads** mirror the wire types and nothing more. A stricter
 *   response schema buys no safety — the server already produced the value —
 *   while a single over-tight rule would reject a legitimate payload and take
 *   the screen down. Missing fields and wrong types are what we are hunting;
 *   they are caught either way.
 */

/**
 * RetroAchievements usernames are alphanumeric. Keeping the charset tight is
 * what stops a request URL from ever being built out of arbitrary input.
 */
export const raUsernameSchema = z
  .string()
  .check(
    z.minLength(1),
    z.maxLength(32),
    z.regex(/^[A-Za-z0-9_-]+$/, 'Invalid RetroAchievements username'),
  );

/** Epoch milliseconds. Left unconstrained on responses — see the note above. */
export const timestampSchema = z.number();

export const raKeyStatusSchema = z.enum(['missing', 'valid', 'invalid']);
export type TRaKeyStatus = z.infer<typeof raKeyStatusSchema>;
