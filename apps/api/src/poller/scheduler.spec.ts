import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setCredentials } from '../credentials/service.ts';
import { SecretBox } from '../crypto/secret-box.ts';
import { openDatabase, type TDatabase } from '../db/index.ts';
import { SseHub } from '../events/hub.ts';
import { MockRaClient } from '../ra/mock-client.ts';
import type { IRaGameProgress, IRaUserSummary } from '../ra/types.ts';
import { testConfig } from '../test/harness.ts';
import { Poller } from './scheduler.ts';

/** Counts what actually leaves the process, per endpoint. */
class CountingRaClient extends MockRaClient {
  gameProgress = 0;
  userSummary = 0;
  completion = 0;

  override async getGameProgress(
    username: string,
    apiKey: string,
    gameId: number,
  ): Promise<IRaGameProgress> {
    this.gameProgress += 1;
    return super.getGameProgress(username, apiKey, gameId);
  }

  override async getUserSummary(username: string): Promise<IRaUserSummary> {
    this.userSummary += 1;
    return super.getUserSummary(username);
  }

  override async getUserCompletionProgress(
    username: string,
    apiKey: string,
    offset: number,
    count: number,
  ) {
    this.completion += 1;
    return super.getUserCompletionProgress(username, apiKey, offset, count);
  }
}

/**
 * The poller has no public "run one tick", so a watch/release round-trip is the
 * honest way to drive it: `watch()` ticks immediately, which is exactly the
 * "someone opened their profile" path under test.
 */
async function tick(poller: Poller, accountIds: number[] = []): Promise<void> {
  const release = poller.watch(accountIds);
  await new Promise((resolve) => setTimeout(resolve, 60));
  release();
}

describe('secondary data is only fetched while someone is watching', () => {
  let db: TDatabase;
  let raClient: CountingRaClient;
  let poller: Poller;
  let accountId: number;

  beforeEach(async () => {
    const config = testConfig();
    db = openDatabase(':memory:');
    const box = new SecretBox(config.credentialsSecret);
    raClient = new CountingRaClient();

    db.prepare(
      `INSERT INTO dashboard_users (login, password_hash, role, created_at)
       VALUES ('owner', 'x', 'user', ?)`,
    ).run(Date.now());

    await setCredentials(db, box, raClient, 1, 'TrackedPlayer', 'mock-api-key-1234');
    accountId = (
      db.prepare('SELECT id FROM ra_accounts WHERE username = ?').get('TrackedPlayer') as {
        id: number;
      }
    ).id;

    poller = new Poller({
      db,
      box,
      raClient,
      hub: new SseHub(),
      config,
      log: { info() {}, warn() {}, error() {} } as never,
    });
  });

  afterEach(() => {
    poller.stop();
    db.close();
  });

  it('spends nothing on game progress, stats or the library when nobody is looking', async () => {
    // An unwatched account still has its achievement feed walked — that is
    // history, and a missed window is lost for good — but nothing else.
    await tick(poller, []);

    expect(raClient.gameProgress).toBe(0);
    expect(raClient.userSummary).toBe(0);
    expect(raClient.completion).toBe(0);

    const achievements = db
      .prepare('SELECT COUNT(*) AS count FROM achievements WHERE ra_account_id = ?')
      .get(accountId) as { count: number };
    expect(achievements.count).toBeGreaterThan(0);
  });

  it('refreshes the displayed game the moment a profile is opened', async () => {
    await tick(poller, [accountId]);

    // Without the on-open refresh this would stay at 0: the touched-games path
    // only fires when a *new* achievement lands.
    expect(raClient.gameProgress).toBeGreaterThan(0);
    expect(raClient.userSummary).toBeGreaterThan(0);

    const progress = db
      .prepare('SELECT COUNT(*) AS count FROM game_progress WHERE ra_account_id = ?')
      .get(accountId) as { count: number };
    expect(progress.count).toBeGreaterThan(0);
  });

  it('refreshes once per opening, not once per tick', async () => {
    const release = poller.watch([accountId]);
    await new Promise((resolve) => setTimeout(resolve, 60));
    const afterOpen = raClient.gameProgress;

    // Stay connected across further ticks with no new unlock.
    const second = poller.watch([accountId]);
    await new Promise((resolve) => setTimeout(resolve, 60));
    second();
    release();

    expect(raClient.gameProgress).toBe(afterOpen);
  });

  it('queues another refresh on re-open, spent at the next due poll', async () => {
    await tick(poller, [accountId]);
    const afterFirst = raClient.gameProgress;

    // Re-opening straight away changes nothing on its own: the account was just
    // polled, so it is not due yet and the queued refresh simply waits. That is
    // the guard that stops a reload loop from becoming a request loop.
    await tick(poller, [accountId]);
    expect(raClient.gameProgress).toBe(afterFirst);

    // Once the account is due again — and the token bucket has refilled, since
    // a spent budget puts the queued refresh back rather than dropping it — the
    // refresh goes out.
    db.prepare('UPDATE ra_accounts SET last_polled_at = 0 WHERE id = ?').run(accountId);
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await tick(poller, [accountId]);

    expect(raClient.gameProgress).toBeGreaterThan(afterFirst);
  });
});
