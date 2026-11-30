import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { appendEvent } from '../events/store.ts';
import {
  createTestContext,
  createUser,
  type ITestContext,
  insertAchievement,
  trackAccount,
} from '../test/harness.ts';

describe('dashboard routes', () => {
  let ctx: ITestContext;
  let cookie: string;
  let accountId: number;

  beforeEach(async () => {
    ctx = await createTestContext();
    cookie = await ctx.login();
    accountId = trackAccount(ctx.db, 1, 'TrackedPlayer');
  });

  afterEach(async () => {
    await ctx.close();
  });

  const get = (url: string) => ctx.app.inject({ method: 'GET', url, headers: { cookie } });

  it('refuses every dashboard route without a session', async () => {
    for (const url of [
      '/api/dashboard/snapshot',
      '/api/dashboard/history',
      '/api/dashboard/catch-up',
    ]) {
      const response = await ctx.app.inject({ method: 'GET', url });
      expect(response.statusCode, url).toBe(401);
    }
  });

  it('returns the tracked player and its achievements in the snapshot', async () => {
    insertAchievement(ctx.db, accountId, { raAchievementId: 101, title: 'First Blood' });

    const response = await get('/api/dashboard/snapshot');
    expect(response.statusCode).toBe(200);

    const body = response.json();
    expect(body.players).toHaveLength(1);
    expect(body.players[0]).toMatchObject({ accountId, username: 'TrackedPlayer' });
    expect(body.recentAchievements).toHaveLength(1);
    expect(body.recentAchievements[0]).toMatchObject({ title: 'First Blood', hardcore: true });
    expect(body.unreadCount).toBe(0);
  });

  it('never leaks an account the user does not follow', async () => {
    const otherUserId = await createUser(ctx.db, 'other', 'other-user-password');
    const otherAccount = trackAccount(ctx.db, otherUserId, 'SomeoneElse');
    insertAchievement(ctx.db, otherAccount, { raAchievementId: 999, title: 'Private Trophy' });

    const snapshot = (await get('/api/dashboard/snapshot')).json();
    expect(snapshot.players.map((p: { username: string }) => p.username)).toEqual([
      'TrackedPlayer',
    ]);
    expect(snapshot.recentAchievements).toHaveLength(0);

    const history = (await get('/api/dashboard/history')).json();
    expect(history).toHaveLength(0);
  });

  it('rejects an out-of-range history limit rather than clamping silently', async () => {
    const response = await get('/api/dashboard/history?limit=500');
    expect(response.statusCode).toBe(400);
  });

  it('filters history by account', async () => {
    const second = trackAccount(ctx.db, 1, 'SecondPlayer');
    insertAchievement(ctx.db, accountId, { raAchievementId: 1, title: 'A' });
    insertAchievement(ctx.db, second, { raAchievementId: 2, title: 'B' });

    const response = await get(`/api/dashboard/history?accountId=${second}`);
    expect(response.statusCode).toBe(200);

    const rows = response.json() as Array<{ title: string }>;
    expect(rows.map((row) => row.title)).toEqual(['B']);
  });

  describe('catch-up', () => {
    /**
     * Reproduces the state a user comes back to: an achievement was ingested
     * while nobody was watching, so a row exists *and* an unread event points at
     * it. Seeding deliberately emits no events, which is why this state could
     * never be observed by simply tracking an account.
     */
    function unlock(raAchievementId: number, title: string, hardcore = true): number {
      insertAchievement(ctx.db, accountId, { raAchievementId, title, hardcore });
      // `hardcore` mirrors the poller's real payload (see ingest.ts); the
      // catch-up query correlates on it as well as the achievement id.
      return appendEvent(ctx.db, 'achievement.unlocked', accountId, {
        achievementId: raAchievementId,
        title,
        hardcore,
      }).id;
    }

    it('lists the achievements missed since the last visit', async () => {
      unlock(11, 'Missed One');
      unlock(12, 'Missed Two');

      const response = await get('/api/dashboard/catch-up');
      expect(response.statusCode).toBe(200);

      const body = response.json();
      expect(body.unreadCount).toBe(2);
      expect(body.achievements.map((a: { title: string }) => a.title).sort()).toEqual([
        'Missed One',
        'Missed Two',
      ]);
    });

    it('clears the list once acknowledged', async () => {
      unlock(11, 'Missed One');

      const ack = await ctx.app.inject({
        method: 'POST',
        url: '/api/dashboard/catch-up/ack',
        headers: { cookie },
        payload: {},
      });
      expect(ack.statusCode).toBe(200);
      expect(ack.json()).toEqual({ unreadCount: 0 });

      const after = (await get('/api/dashboard/catch-up')).json();
      expect(after.achievements).toHaveLength(0);
      expect(after.unreadCount).toBe(0);
    });

    it('acknowledges only up to the requested event id', async () => {
      unlock(11, 'Missed One');
      const secondEventId = unlock(12, 'Missed Two');
      unlock(13, 'Missed Three');

      const ack = await ctx.app.inject({
        method: 'POST',
        url: '/api/dashboard/catch-up/ack',
        headers: { cookie },
        payload: { upToEventId: secondEventId },
      });

      expect(ack.json()).toEqual({ unreadCount: 1 });
      const after = (await get('/api/dashboard/catch-up')).json();
      expect(after.achievements.map((a: { title: string }) => a.title)).toEqual(['Missed Three']);
    });

    describe('acknowledging up to an event', () => {
      const ack = (payload: unknown) =>
        ctx.app.inject({
          method: 'POST',
          url: '/api/dashboard/catch-up/ack',
          headers: { cookie },
          payload: payload as object,
        });
      const readMarker = async (): Promise<number> =>
        (await get('/api/dashboard/snapshot')).json().readMarker;

      it('moves the marker forward to the given event', async () => {
        const first = unlock(11, 'One');
        unlock(12, 'Two');

        expect((await ack({ upToEventId: first })).statusCode).toBe(200);
        expect(await readMarker()).toBe(first);
      });

      it('is a no-op for a lower id, whatever the order of racing tabs', async () => {
        const first = unlock(11, 'One');
        const second = unlock(12, 'Two');

        await ack({ upToEventId: second });
        const lower = await ack({ upToEventId: first });

        expect(lower.statusCode).toBe(200);
        expect(lower.json()).toEqual({ unreadCount: 0 });
        expect(await readMarker()).toBe(second);
      });

      it('rejects an id that does not exist, without moving the marker', async () => {
        const first = unlock(11, 'One');

        const response = await ack({ upToEventId: first + 1000 });

        expect(response.statusCode).toBe(404);
        expect(await readMarker()).toBe(0);
      });

      it('rejects an event from an account the caller does not follow', async () => {
        const otherUserId = await createUser(ctx.db, 'other', 'other-user-password');
        const otherAccount = trackAccount(ctx.db, otherUserId, 'SomeoneElse');
        const foreign = appendEvent(ctx.db, 'achievement.unlocked', otherAccount, {
          achievementId: 55,
        }).id;

        const response = await ack({ upToEventId: foreign });

        expect(response.statusCode).toBe(404);
        expect(await readMarker()).toBe(0);
      });

      it('rejects a malformed id instead of acknowledging everything', async () => {
        unlock(11, 'One');

        expect((await ack({ upToEventId: 'soon' })).statusCode).toBe(400);
        expect((await ack({ upToEventId: -3 })).statusCode).toBe(400);
        expect(await readMarker()).toBe(0);
      });

      it('still acknowledges everything when the id is absent', async () => {
        unlock(11, 'One');
        const last = unlock(12, 'Two');

        const response = await ack({});

        expect(response.json()).toEqual({ unreadCount: 0 });
        expect(await readMarker()).toBe(last);
      });
    });

    it('lists a single entry when only one mode was unlocked', async () => {
      // The same ra_achievement_id can legitimately exist twice — once softcore,
      // once hardcore. Correlating on the id alone surfaced both rows for one
      // unlock, so the catch-up screen double-counted it.
      insertAchievement(ctx.db, accountId, {
        raAchievementId: 21,
        title: 'Dual Mode',
        hardcore: false,
      });
      unlock(21, 'Dual Mode', true);

      const body = (await get('/api/dashboard/catch-up')).json();

      expect(body.achievements.map((a: { title: string }) => a.title)).toEqual(['Dual Mode']);
      expect(body.achievements[0].hardcore).toBe(true);
    });

    it('never counts another user’s unread events', async () => {
      const otherUserId = await createUser(ctx.db, 'other', 'other-user-password');
      const otherAccount = trackAccount(ctx.db, otherUserId, 'SomeoneElse');
      insertAchievement(ctx.db, otherAccount, { raAchievementId: 55, title: 'Not Yours' });
      appendEvent(ctx.db, 'achievement.unlocked', otherAccount, { achievementId: 55 });

      const body = (await get('/api/dashboard/catch-up')).json();
      expect(body.unreadCount).toBe(0);
      expect(body.achievements).toHaveLength(0);
    });
  });
});
