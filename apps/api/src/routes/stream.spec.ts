import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { appendEvent, type IStoredEvent } from '../events/store.ts';
import { createTestContext, createUser, type ITestContext, trackAccount } from '../test/harness.ts';
import { SseTestClient } from '../test/sse-client.ts';

describe('SSE stream', () => {
  let ctx: ITestContext;
  let baseUrl: string;
  let cookie: string;
  let accountId: number;
  const open: SseTestClient[] = [];

  beforeEach(async () => {
    ctx = await createTestContext();
    baseUrl = await ctx.listen();
    cookie = await ctx.login();
    accountId = trackAccount(ctx.db, 1, 'TrackedPlayer');
  });

  afterEach(async () => {
    for (const client of open) client.close();
    open.length = 0;
    await ctx.close();
  });

  async function connect(options: { cookie?: string; lastEventId?: number } = {}) {
    const client = await SseTestClient.connect(`${baseUrl}/api/stream`, {
      cookie,
      ...options,
    });
    open.push(client);
    return client;
  }

  /** Persists an event and fans it out, exactly as the poller does. */
  function emit(targetAccountId: number | null, title: string): IStoredEvent {
    const event = appendEvent(ctx.db, 'achievement.unlocked', targetAccountId, {
      achievementId: 1,
      title,
    });
    ctx.hub.broadcast(event);
    return event;
  }

  it('refuses to open a stream without a session', async () => {
    const response = await fetch(`${baseUrl}/api/stream`, {
      headers: { accept: 'text/event-stream' },
    });
    expect(response.status).toBe(401);
    await response.body?.cancel();
  });

  it('opens with the reconnect delay preamble and the streaming headers', async () => {
    const response = await fetch(`${baseUrl}/api/stream`, {
      headers: { accept: 'text/event-stream', cookie },
    });

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    // Both are what stop nginx from buffering the stream into silence.
    expect(response.headers.get('cache-control')).toContain('no-transform');
    expect(response.headers.get('x-accel-buffering')).toBe('no');

    const reader = response.body?.getReader();
    const first = await reader?.read();
    expect(new TextDecoder().decode(first?.value)).toContain('retry:');
    await reader?.cancel();
  });

  it('delivers an event broadcast after the client connected', async () => {
    const client = await connect();

    const event = emit(accountId, 'Live Unlock');

    const frame = await client.waitFor((f) => f.event === 'achievement.unlocked');
    expect(frame.id).toBe(event.id);
    expect(frame.data).toMatchObject({
      type: 'achievement.unlocked',
      raAccountId: accountId,
      payload: { title: 'Live Unlock' },
    });
  });

  it('replays what was missed when reconnecting with Last-Event-ID', async () => {
    // Simulates an outage: the browser was away while these three landed.
    const first = emit(accountId, 'While Away 1');
    emit(accountId, 'While Away 2');
    emit(accountId, 'While Away 3');

    // The browser resends the last id it saw, so it must receive only what
    // followed it — no gap, and no duplicate of the frame it already rendered.
    const client = await connect({ lastEventId: first.id });

    const replayed = await client.waitFor(
      (f) => (f.data as { payload: { title: string } }).payload.title === 'While Away 3',
    );
    expect(replayed.id).toBe(first.id + 2);

    const titles = client.frames.map(
      (f) => (f.data as { payload: { title: string } }).payload.title,
    );
    expect(titles).toEqual(['While Away 2', 'While Away 3']);
  });

  it('accepts the same replay cursor through the ?since= query parameter', async () => {
    const first = emit(accountId, 'Missed A');
    emit(accountId, 'Missed B');

    const client = await SseTestClient.connect(`${baseUrl}/api/stream?since=${first.id}`, {
      cookie,
    });
    open.push(client);

    const frame = await client.waitFor(() => true);
    expect((frame.data as { payload: { title: string } }).payload.title).toBe('Missed B');
  });

  it('replays nothing when the client is already up to date', async () => {
    const latest = emit(accountId, 'Already Seen');

    const client = await connect({ lastEventId: latest.id });
    await client.drain(300);

    expect(client.frames).toHaveLength(0);
  });

  it('never delivers an event for an account the client does not follow', async () => {
    const otherUserId = await createUser(ctx.db, 'other', 'other-user-password');
    const otherAccount = trackAccount(ctx.db, otherUserId, 'SomeoneElse');

    const client = await connect();
    emit(otherAccount, 'Not Yours');
    emit(accountId, 'Yours');

    // Waiting for the *second* event proves the first was skipped rather than
    // merely slow: fan-out preserves order.
    const frame = await client.waitFor((f) => f.event === 'achievement.unlocked');
    expect((frame.data as { payload: { title: string } }).payload.title).toBe('Yours');
    expect(client.frames).toHaveLength(1);
  });

  it('does not replay another user’s history on reconnect', async () => {
    const otherUserId = await createUser(ctx.db, 'other', 'other-user-password');
    const otherAccount = trackAccount(ctx.db, otherUserId, 'SomeoneElse');

    const marker = emit(accountId, 'Baseline');
    emit(otherAccount, 'Private');

    const client = await connect({ lastEventId: marker.id });
    await client.drain(300);

    expect(client.frames).toHaveLength(0);
  });

  it('broadcasts an account-less event to every connected client', async () => {
    const client = await connect();

    const event = appendEvent(ctx.db, 'poller.status', null, { state: 'degraded' });
    ctx.hub.broadcast(event);

    const frame = await client.waitFor((f) => f.event === 'poller.status');
    expect(frame.data).toMatchObject({ payload: { state: 'degraded' } });
  });

  it('releases the connection from the hub when the client disconnects', async () => {
    const client = await connect();
    await client.waitFor(() => true, 200).catch(() => undefined);

    expect(ctx.hub.size).toBe(1);

    client.close();
    await waitUntil(() => ctx.hub.size === 0);
    expect(ctx.hub.size).toBe(0);
  });
});

async function waitUntil(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`condition not met within ${timeoutMs}ms`);
}
