import type { FastifyBaseLogger, FastifyInstance } from 'fastify';
import { pino } from 'pino';
import { buildApp } from '../app.ts';
import { hashPassword } from '../auth/password.ts';
import { SESSION_COOKIE } from '../auth/sessions.ts';
import type { TConfig } from '../config.ts';
import { SecretBox } from '../crypto/secret-box.ts';
import { openDatabase, type TDatabase } from '../db/index.ts';
import { SseHub } from '../events/hub.ts';
import { Poller } from '../poller/scheduler.ts';
import { MockRaClient } from '../ra/mock-client.ts';
import type { IRaClient } from '../ra/types.ts';

/**
 * Integration-test harness.
 *
 * Every dependency is real except the RetroAchievements client: the database is
 * a genuine SQLite instance (in memory), the routes, auth plugin, cookie signing
 * and rate limiter are the production ones. That is the point — these tests
 * exist to cover the wiring that unit tests cannot reach.
 */
export interface ITestContext {
  app: FastifyInstance;
  db: TDatabase;
  config: TConfig;
  hub: SseHub;
  poller: Poller;
  /** Logs in and returns the signed session cookie, ready for a Cookie header. */
  login: (login?: string, password?: string) => Promise<string>;
  /**
   * Binds a real socket and returns its base URL. Only the SSE tests need it:
   * `inject()` cannot observe a response that never ends.
   */
  listen: () => Promise<string>;
  close: () => Promise<void>;
}

export const TEST_ADMIN = { login: 'admin', password: 'correct-horse-battery' };

/** 32+ characters, as the config schema requires. Test-only, never a real key. */
const TEST_SECRET = 'test-secret-value-for-unit-tests-only';

export function testConfig(overrides: Partial<TConfig> = {}): TConfig {
  return {
    nodeEnv: 'test',
    host: '127.0.0.1',
    port: 0,
    logLevel: 'fatal',
    trustProxyHops: 0,
    databasePath: ':memory:',
    sessionSecret: TEST_SECRET,
    credentialsSecret: TEST_SECRET,
    adminLogin: TEST_ADMIN.login,
    adminPassword: TEST_ADMIN.password,
    pollerEnabled: false,
    raMock: true,
    autoPauseDays: 90,
    seedWindowDays: 30,
    backfillChunkDays: 30,
    backfillMaxChunks: 48,
    eventsRetentionDays: 30,
    gameCatalogueTtlHours: 24,
    completionRefreshHours: 6,
    consolesRefreshDays: 30,
    ...overrides,
  };
}

/**
 * `raClient` is overridable so a test can count outbound calls — the only way
 * to prove a cache actually avoided one rather than merely returning the right
 * body.
 */
export async function createTestContext(
  overrides: Partial<TConfig> = {},
  raClient: IRaClient = new MockRaClient(),
): Promise<ITestContext> {
  const config = testConfig(overrides);
  const db = openDatabase(config.databasePath);
  const secretBox = new SecretBox(config.credentialsSecret);
  const hub = new SseHub();
  // `silent` keeps a failing assertion readable; the app still exercises every
  // log call, so a logger-shaped bug would still throw.
  const logger: FastifyBaseLogger = pino({ level: 'silent' });
  const poller = new Poller({ db, box: secretBox, raClient, hub, config, log: logger });

  const app = await buildApp({ config, db, secretBox, raClient, hub, poller, logger });
  await app.ready();

  await createUser(db, TEST_ADMIN.login, TEST_ADMIN.password, 'admin');

  const login: ITestContext['login'] = async (
    userLogin = TEST_ADMIN.login,
    password = TEST_ADMIN.password,
  ) => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { login: userLogin, password },
    });

    if (response.statusCode !== 200) {
      throw new Error(`login failed with ${response.statusCode}: ${response.body}`);
    }

    const cookie = response.cookies.find((entry) => entry.name === SESSION_COOKIE);
    if (!cookie) throw new Error('login succeeded but set no session cookie');

    return `${SESSION_COOKIE}=${cookie.value}`;
  };

  let baseUrl: string | null = null;

  return {
    app,
    db,
    config,
    hub,
    poller,
    login,
    listen: async () => {
      if (baseUrl) return baseUrl;
      // Port 0 lets the OS pick a free port, so parallel test files never clash.
      const address = await app.listen({ host: '127.0.0.1', port: 0 });
      baseUrl = address;
      return address;
    },
    close: async () => {
      hub.closeAll();
      poller.stop();
      await app.close();
      db.close();
    },
  };
}

export async function createUser(
  db: TDatabase,
  login: string,
  password: string,
  role: 'admin' | 'user' = 'user',
): Promise<number> {
  const result = db
    .prepare(
      `INSERT INTO dashboard_users (login, password_hash, role, must_change_password, created_at)
       VALUES (?, ?, ?, 0, ?)`,
    )
    .run(login, await hashPassword(password), role, Date.now());

  return Number(result.lastInsertRowid);
}

/**
 * Creates a tracked RA account and subscribes `userId` to it.
 *
 * The account is marked as just-polled and already seeded. This is not
 * cosmetic: opening a stream calls `poller.watch()`, which ticks immediately,
 * and a due account with no API key is genuinely stranded — the poller would
 * emit a real `credentials.invalid` event and pollute every assertion about
 * what a client received. "Not due yet" is the ordinary steady state, and it
 * keeps the poller silent so stream tests measure only the stream.
 */
export function trackAccount(db: TDatabase, userId: number, username: string): number {
  const now = Date.now();
  const account = db
    .prepare(
      `INSERT INTO ra_accounts (username, display_name, last_polled_at, seeded_at, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    )
    .run(username, username, now, now, now);
  const accountId = Number(account.lastInsertRowid);

  db.prepare(
    `INSERT INTO subscriptions (dashboard_user_id, ra_account_id, is_primary, sort_order, created_at)
     VALUES (?, ?, 0, 0, ?)`,
  ).run(userId, accountId, now);

  return accountId;
}

export interface IAchievementSeed {
  raAchievementId: number;
  title?: string;
  points?: number;
  gameId?: number;
  gameTitle?: string;
  earnedAt?: number;
  hardcore?: boolean;
}

export function insertAchievement(
  db: TDatabase,
  accountId: number,
  seed: IAchievementSeed,
): number {
  const now = Date.now();
  const result = db
    .prepare(
      `INSERT INTO achievements
         (ra_account_id, ra_achievement_id, title, description, points, badge_name,
          game_id, game_title, game_icon, hardcore, earned_at, discovered_at)
       VALUES (?, ?, ?, '', ?, NULL, ?, ?, NULL, ?, ?, ?)`,
    )
    .run(
      accountId,
      seed.raAchievementId,
      seed.title ?? `Achievement ${seed.raAchievementId}`,
      seed.points ?? 10,
      seed.gameId ?? 1,
      seed.gameTitle ?? 'Test Game',
      seed.hardcore === false ? 0 : 1,
      seed.earnedAt ?? now,
      now,
    );

  return Number(result.lastInsertRowid);
}
