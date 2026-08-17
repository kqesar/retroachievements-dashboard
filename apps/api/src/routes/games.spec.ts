import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MockRaClient } from '../ra/mock-client.ts';
import type { IRaGameProgress } from '../ra/types.ts';
import {
  createTestContext,
  createUser,
  type ITestContext,
  insertAchievement,
  trackAccount,
} from '../test/harness.ts';

/** Wraps the fixture client so a test can prove a call did or did not happen. */
class CountingRaClient extends MockRaClient {
  gameProgressCalls = 0;

  override async getGameProgress(
    username: string,
    apiKey: string,
    gameId: number,
  ): Promise<IRaGameProgress> {
    this.gameProgressCalls += 1;
    return super.getGameProgress(username, apiKey, gameId);
  }
}

/** A game id the fixture catalogue knows about. */
const GAME_ID = 1448;

describe('game routes', () => {
  let ctx: ITestContext;
  let raClient: CountingRaClient;
  let cookie: string;
  let accountId: number;

  beforeEach(async () => {
    raClient = new CountingRaClient();
    ctx = await createTestContext({}, raClient);
    cookie = await ctx.login();

    // A real key, stored the real way: the refresh path decrypts it, so a
    // hand-inserted row would not exercise what production does.
    const stored = await ctx.app.inject({
      method: 'PUT',
      url: '/api/credentials',
      headers: { cookie },
      payload: { raUsername: 'TrackedPlayer', apiKey: 'mock-api-key-1234' },
    });
    expect(stored.statusCode).toBe(200);

    // setCredentials links the user's own RA account as their primary.
    const account = ctx.db
      .prepare('SELECT id FROM ra_accounts WHERE username = ?')
      .get('TrackedPlayer') as { id: number };
    accountId = account.id;
  });

  afterEach(async () => {
    await ctx.close();
  });

  const get = (url: string) => ctx.app.inject({ method: 'GET', url, headers: { cookie } });

  it('refuses the route without a session', async () => {
    const response = await ctx.app.inject({
      method: 'GET',
      url: `/api/games/${GAME_ID}?accountId=${accountId}`,
    });
    expect(response.statusCode).toBe(401);
  });

  it('rejects malformed ids rather than passing them to the database', async () => {
    for (const url of [
      `/api/games/not-a-number?accountId=${accountId}`,
      `/api/games/${GAME_ID}`,
      `/api/games/${GAME_ID}?accountId=0`,
      `/api/games/-5?accountId=${accountId}`,
    ]) {
      const response = await get(url);
      expect(response.statusCode, url).toBe(400);
    }
  });

  it('hides an account the caller does not follow behind a 404', async () => {
    const otherUserId = await createUser(ctx.db, 'other', 'other-user-password');
    const otherAccount = trackAccount(ctx.db, otherUserId, 'SomeoneElse');

    const response = await get(`/api/games/${GAME_ID}?accountId=${otherAccount}`);
    // 404 and not 403: probing ids must not reveal which accounts exist.
    expect(response.statusCode).toBe(404);
    expect(raClient.gameProgressCalls).toBe(0);
  });

  it('fetches and persists the catalogue on a cache miss', async () => {
    const response = await get(`/api/games/${GAME_ID}?accountId=${accountId}`);

    expect(response.statusCode).toBe(200);
    expect(raClient.gameProgressCalls).toBe(1);

    const body = response.json();
    expect(body.stale).toBe(false);
    expect(body.game).toMatchObject({ gameId: GAME_ID, consoleName: 'SNES/Super Famicom' });
    expect(body.player).toMatchObject({ accountId, username: 'TrackedPlayer' });
    expect(body.achievements.length).toBeGreaterThan(0);

    const stored = ctx.db
      .prepare('SELECT COUNT(*) AS count FROM game_achievements WHERE game_id = ?')
      .get(GAME_ID) as { count: number };
    expect(stored.count).toBe(body.achievements.length);
  });

  it('serves a second request from SQLite without calling RetroAchievements', async () => {
    await get(`/api/games/${GAME_ID}?accountId=${accountId}`);
    expect(raClient.gameProgressCalls).toBe(1);

    const second = await get(`/api/games/${GAME_ID}?accountId=${accountId}`);

    expect(second.statusCode).toBe(200);
    // The whole point of persisting the catalogue: the second visitor pays
    // nothing, in latency or in quota.
    expect(raClient.gameProgressCalls).toBe(1);
    expect(second.json().stale).toBe(false);
  });

  it('carries every achievement type through, including the unclassified null', async () => {
    const body = (await get(`/api/games/${GAME_ID}?accountId=${accountId}`)).json();
    const types = new Set(body.achievements.map((a: { type: string | null }) => a.type));

    expect(types).toContain('missable');
    expect(types).toContain('progression');
    expect(types).toContain('win_condition');
    expect(types).toContain(null);
  });

  it('keeps RetroAchievements display order so an unlock never reorders the list', async () => {
    const body = (await get(`/api/games/${GAME_ID}?accountId=${accountId}`)).json();
    const orders = body.achievements.map((a: { displayOrder: number }) => a.displayOrder);

    expect(orders).toEqual([...orders].sort((a, b) => a - b));
  });

  it('folds hardcore and softcore unlocks into one row', async () => {
    // Two rows in `achievements` by design — the UNIQUE key keeps the modes
    // distinct — but one line on screen.
    insertAchievement(ctx.db, accountId, {
      raAchievementId: 100_002,
      gameId: GAME_ID,
      hardcore: true,
      earnedAt: 2_000,
    });
    insertAchievement(ctx.db, accountId, {
      raAchievementId: 100_002,
      gameId: GAME_ID,
      hardcore: false,
      earnedAt: 1_000,
    });

    const body = (await get(`/api/games/${GAME_ID}?accountId=${accountId}`)).json();
    const rows = body.achievements.filter(
      (a: { achievementId: number }) => a.achievementId === 100_002,
    );

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ earnedAt: 1_000, earnedHardcoreAt: 2_000 });
  });

  it('leaves locked achievements with no unlock timestamps', async () => {
    const body = (await get(`/api/games/${GAME_ID}?accountId=${accountId}`)).json();
    const locked = body.achievements.find(
      (a: { achievementId: number }) => a.achievementId === 900_001,
    );

    expect(locked).toMatchObject({ earnedAt: null, earnedHardcoreAt: null, type: 'missable' });
  });

  it('serves the cached catalogue with stale:true when the call budget is spent', async () => {
    await get(`/api/games/${GAME_ID}?accountId=${accountId}`);
    const callsAfterWarmup = raClient.gameProgressCalls;

    // Age the catalogue past its TTL so a refresh is due...
    ctx.db.prepare('UPDATE games SET updated_at = 0 WHERE game_id = ?').run(GAME_ID);
    // ...then drain the shared bucket the poller and this route both draw from.
    while (ctx.poller.tryConsumeBudget(1)) {
      // deliberately empty
    }

    const response = await get(`/api/games/${GAME_ID}?accountId=${accountId}`);

    expect(response.statusCode).toBe(200);
    expect(raClient.gameProgressCalls).toBe(callsAfterWarmup);
    // A stale list beats an error page, as long as the client can say so.
    expect(response.json().stale).toBe(true);
    expect(response.json().achievements.length).toBeGreaterThan(0);
  });
});

describe('unlocks that predate the tracking window', () => {
  let ctx: ITestContext;
  let raClient: CountingRaClient;
  let cookie: string;
  let accountId: number;

  beforeEach(async () => {
    raClient = new CountingRaClient();
    ctx = await createTestContext({}, raClient);
    cookie = await ctx.login();
    await ctx.app.inject({
      method: 'PUT',
      url: '/api/credentials',
      headers: { cookie },
      payload: { raUsername: 'TrackedPlayer', apiKey: 'mock-api-key-1234' },
    });
    accountId = (
      ctx.db.prepare('SELECT id FROM ra_accounts WHERE username = ?').get('TrackedPlayer') as {
        id: number;
      }
    ).id;
  });

  afterEach(async () => {
    await ctx.close();
  });

  /*
   * The real-world case this exists for: an achievement earned a year before
   * the account was ever tracked. `achievements` is filled by walking time
   * windows, so no window can ever reach it — but the per-game response says
   * plainly that it is unlocked. Reported on The Legend of Zelda: A Link to the
   * Past, where the screen showed 25/109 against RetroAchievements' 26.
   */
  it('records an unlock no polling window could ever have seen', async () => {
    const before = ctx.db
      .prepare('SELECT COUNT(*) AS count FROM achievements WHERE ra_account_id = ?')
      .get(accountId) as { count: number };
    expect(before.count).toBe(0);

    const body = (
      await ctx.app.inject({
        method: 'GET',
        url: `/api/games/${GAME_ID}?accountId=${accountId}`,
        headers: { cookie },
      })
    ).json();

    const unlocked = body.achievements.filter(
      (a: { earnedAt: number | null; earnedHardcoreAt: number | null }) =>
        a.earnedAt !== null || a.earnedHardcoreAt !== null,
    );
    expect(unlocked.length).toBeGreaterThan(0);

    const stored = ctx.db
      .prepare('SELECT COUNT(*) AS count FROM achievements WHERE ra_account_id = ? AND game_id = ?')
      .get(accountId, GAME_ID) as { count: number };
    expect(stored.count).toBe(unlocked.length);
  });

  it('writes one row per unlock, not a hardcore and a softcore one', async () => {
    await ctx.app.inject({
      method: 'GET',
      url: `/api/games/${GAME_ID}?accountId=${accountId}`,
      headers: { cookie },
    });

    // RetroAchievements sets both dates for a hardcore unlock; the feed models
    // that as a single hardcore row, and this path must not diverge.
    const duplicated = ctx.db
      .prepare(
        `SELECT ra_achievement_id FROM achievements
          WHERE ra_account_id = ? GROUP BY ra_achievement_id HAVING COUNT(*) > 1`,
      )
      .all(accountId);
    expect(duplicated).toEqual([]);

    const softcore = ctx.db
      .prepare(
        'SELECT COUNT(*) AS count FROM achievements WHERE ra_account_id = ? AND hardcore = 0',
      )
      .get(accountId) as { count: number };
    expect(softcore.count).toBe(0);
  });

  it('stays silent: a backfilled unlock is a discovery, not a notification', async () => {
    await ctx.app.inject({
      method: 'GET',
      url: `/api/games/${GAME_ID}?accountId=${accountId}`,
      headers: { cookie },
    });

    // Emitting these would ring the chime and inflate the catch-up count with
    // year-old achievements.
    const events = ctx.db
      .prepare("SELECT COUNT(*) AS count FROM events WHERE type = 'achievement.unlocked'")
      .get() as { count: number };
    expect(events.count).toBe(0);

    const unread = (
      await ctx.app.inject({
        method: 'GET',
        url: '/api/dashboard/snapshot',
        headers: { cookie },
      })
    ).json().unreadCount;
    expect(unread).toBe(0);
  });

  it('is idempotent across repeated refreshes', async () => {
    const fetchOnce = async () => {
      ctx.db.prepare('UPDATE games SET updated_at = 0 WHERE game_id = ?').run(GAME_ID);
      await ctx.app.inject({
        method: 'GET',
        url: `/api/games/${GAME_ID}?accountId=${accountId}`,
        headers: { cookie },
      });
      return (
        ctx.db
          .prepare('SELECT COUNT(*) AS count FROM achievements WHERE ra_account_id = ?')
          .get(accountId) as { count: number }
      ).count;
    };

    expect(await fetchOnce()).toBe(await fetchOnce());
  });
});
