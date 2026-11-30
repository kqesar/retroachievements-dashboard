import { readFileSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { z } from 'zod';

/** Package root: `src/` sits directly under it. */
const APP_ROOT = resolve(import.meta.dirname, '..');

/**
 * Resolves a relative database path against the application root rather than
 * the process working directory.
 *
 * Without this, `./data/dashboard.sqlite` lands in a different place depending
 * on where the process was launched from — which silently produced two separate
 * databases during development.
 */
function resolveDataPath(path: string): string {
  return isAbsolute(path) ? path : resolve(APP_ROOT, path);
}

/**
 * Secrets are read from a file when `<NAME>_FILE` points at one (Docker secrets
 * mount at /run/secrets/*), falling back to the plain env var for local dev.
 * Env vars leak through `docker inspect` and /proc/<pid>/environ, so production
 * always uses the file form.
 */
function readSecret(name: string): string | undefined {
  const filePath = process.env[`${name}_FILE`];
  if (filePath) return readFileSync(filePath, 'utf8').trim();
  return process.env[name];
}

const booleanFromEnv = z.enum(['true', 'false']).transform((value) => value === 'true');

const configSchema = z.object({
  nodeEnv: z.enum(['development', 'production', 'test']).default('development'),
  host: z.string().default('0.0.0.0'),
  port: z.coerce.number().int().positive().default(3000),
  logLevel: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  /**
   * Reverse proxies in front of the API that append to X-Forwarded-For.
   * `request.ip`, the key of every rate limit, is the address that many hops
   * back from the socket. Too high and the API believes an entry the client
   * wrote itself; too low and every client shares the proxy's address. 0 trusts
   * nothing, which fails closed; docker-compose.yml sets the shipped 2.
   */
  trustProxyHops: z.coerce.number().int().min(0).default(0),

  databasePath: z.string().default('./data/dashboard.sqlite').transform(resolveDataPath),

  sessionSecret: z.string().min(32, 'SESSION_SECRET must be at least 32 characters'),
  credentialsSecret: z.string().min(32, 'CREDENTIALS_SECRET must be at least 32 characters'),

  adminLogin: z.string().min(1),
  adminPassword: z.string().min(12, 'ADMIN_PASSWORD must be at least 12 characters'),

  pollerEnabled: booleanFromEnv.default(false),
  raMock: booleanFromEnv.default(false),

  autoPauseDays: z.coerce.number().int().positive().default(90),
  seedWindowDays: z.coerce.number().int().positive().default(30),
  backfillChunkDays: z.coerce.number().int().positive().default(30),
  backfillMaxChunks: z.coerce.number().int().positive().default(48),
  eventsRetentionDays: z.coerce.number().int().positive().default(30),
  /**
   * How long a stored game catalogue is served without asking RetroAchievements
   * again. A set's titles, points and types change only when its author edits
   * it, so a day is generous; the player's own unlocks come from the local
   * `achievements` table and are never subject to this.
   */
  gameCatalogueTtlHours: z.coerce.number().int().positive().default(24),
  /**
   * Minimum gap between two walks of an account's library. The walk is the most
   * expensive call in the app, and its answer only moves when the player earns
   * an award — so it is gated on new activity as well as on this interval.
   */
  completionRefreshHours: z.coerce.number().int().positive().default(6),
  /** The console list changes only when RetroAchievements adds a platform. */
  consolesRefreshDays: z.coerce.number().int().positive().default(30),
});

export type TConfig = z.infer<typeof configSchema>;

export function loadConfig(): TConfig {
  const result = configSchema.safeParse({
    nodeEnv: process.env.NODE_ENV,
    host: process.env.API_HOST,
    port: process.env.API_PORT,
    logLevel: process.env.LOG_LEVEL,
    trustProxyHops: process.env.TRUST_PROXY_HOPS,

    databasePath: process.env.DATABASE_PATH,

    sessionSecret: readSecret('SESSION_SECRET'),
    credentialsSecret: readSecret('CREDENTIALS_SECRET'),

    adminLogin: process.env.ADMIN_LOGIN,
    adminPassword: readSecret('ADMIN_PASSWORD'),

    pollerEnabled: process.env.POLLER_ENABLED,
    raMock: process.env.RA_MOCK,

    autoPauseDays: process.env.AUTO_PAUSE_DAYS,
    seedWindowDays: process.env.SEED_WINDOW_DAYS,
    backfillChunkDays: process.env.BACKFILL_CHUNK_DAYS,
    backfillMaxChunks: process.env.BACKFILL_MAX_CHUNKS,
    eventsRetentionDays: process.env.EVENTS_RETENTION_DAYS,
    gameCatalogueTtlHours: process.env.GAME_CATALOGUE_TTL_HOURS,
    completionRefreshHours: process.env.COMPLETION_REFRESH_HOURS,
    consolesRefreshDays: process.env.CONSOLES_REFRESH_DAYS,
  });

  if (!result.success) {
    // Field names only — never print the values, they are secrets.
    const issues = result.error.issues
      .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid configuration:\n${issues}\n\nSee .env.example.`);
  }

  return result.data;
}
