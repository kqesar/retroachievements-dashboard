/**
 * The HTTP contract between `@ra-dashboard/api` and `@ra-dashboard/web`.
 *
 * Each payload is declared once, as a Zod schema, and every TypeScript type is
 * derived from it with `z.infer`. Never the other way round, and never both
 * maintained in parallel — that is precisely the arrangement that let
 * `/auth/login` drop a field the front declared as required.
 *
 * Consumed as TypeScript source: there is no build step. Node 26 strips the
 * types on the API side, Vite compiles them into the bundle on the web side.
 */
export * from './common.ts';
export * from './credentials.ts';
export * from './dashboard.ts';
export * from './errors.ts';
export * from './games.ts';
export * from './session.ts';
export * from './subscriptions.ts';
