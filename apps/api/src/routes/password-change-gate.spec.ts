import type { FastifyBaseLogger } from 'fastify';
import { pino } from 'pino';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { seedAdmin } from '../auth/seed.ts';
import { SESSION_COOKIE } from '../auth/sessions.ts';
import { createTestContext, type ITestContext, TEST_ADMIN } from '../test/harness.ts';

const NEW_PASSWORD = 'a-fresh-long-password';

const REFUSAL = { code: 'password_change_required', message: expect.any(String) };

/**
 * At least one route per router, plus the session routes that sit next to the
 * exempt ones. The deny is the default in `requireAuth`, so a route added later
 * is covered without being listed here; this list proves it on each router.
 */
const BLOCKED_ROUTES = [
  { method: 'GET', url: '/api/auth/sessions' },
  { method: 'DELETE', url: '/api/auth/sessions' },
  { method: 'GET', url: '/api/credentials' },
  { method: 'DELETE', url: '/api/credentials' },
  { method: 'GET', url: '/api/subscriptions' },
  { method: 'GET', url: '/api/dashboard/snapshot' },
  { method: 'GET', url: '/api/dashboard/history' },
  { method: 'GET', url: '/api/dashboard/catch-up' },
  { method: 'GET', url: '/api/games/1?accountId=1' },
] as const;

describe('forced password change', () => {
  let ctx: ITestContext;
  let cookie: string;

  beforeEach(async () => {
    ctx = await createTestContext();
    // Reproduces a first boot: the harness user is replaced by the real seed,
    // so these tests cover the account production actually creates.
    ctx.db.prepare('DELETE FROM dashboard_users').run();
    const logger: FastifyBaseLogger = pino({ level: 'silent' });
    await seedAdmin(ctx.db, ctx.config, logger);
    cookie = await ctx.login();
  });

  afterEach(async () => {
    await ctx.close();
  });

  /** Follows the session rotation, as a browser would from the Set-Cookie header. */
  async function changePassword(currentPassword: string, newPassword: string) {
    const response = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/change-password',
      headers: { cookie },
      payload: { currentPassword, newPassword },
    });
    const issued = response.cookies.find((entry) => entry.name === SESSION_COOKIE);
    if (issued) cookie = `${SESSION_COOKIE}=${issued.value}`;
    return response;
  }

  it.each(BLOCKED_ROUTES)('refuses $method $url with a stable code', async (route) => {
    const response = await ctx.app.inject({ ...route, headers: { cookie } });

    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual(REFUSAL);
  });

  it('refuses the live stream before it writes a single event-stream byte', async () => {
    const baseUrl = await ctx.listen();
    const response = await fetch(`${baseUrl}/api/stream`, {
      headers: { accept: 'text/event-stream', cookie },
    });

    expect(response.status).toBe(403);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(await response.json()).toEqual(REFUSAL);
    expect(ctx.hub.size).toBe(0);
  });

  it('still reports the session, so the client can tell why it is blocked', async () => {
    const response = await ctx.app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ login: TEST_ADMIN.login, mustChangePassword: true });
  });

  it('still lets the user sign out', async () => {
    const response = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { cookie },
    });

    expect(response.statusCode).toBe(204);
  });

  it('lifts the block as soon as the password changes, without a new sign-in', async () => {
    const changed = await changePassword(TEST_ADMIN.password, NEW_PASSWORD);
    expect(changed.statusCode).toBe(204);

    // Only the cookie the change itself issued: the caller must neither be
    // signed out nor carry a stale flag until the next login.
    const me = await ctx.app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie } });
    expect(me.json()).toMatchObject({ mustChangePassword: false });

    for (const route of BLOCKED_ROUTES) {
      const response = await ctx.app.inject({ ...route, headers: { cookie } });
      expect(response.statusCode, `${route.method} ${route.url}`).not.toBe(403);
    }
  });

  it('opens the live stream once the password has changed', async () => {
    await changePassword(TEST_ADMIN.password, NEW_PASSWORD);

    const baseUrl = await ctx.listen();
    const response = await fetch(`${baseUrl}/api/stream`, {
      headers: { accept: 'text/event-stream', cookie },
    });

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    await response.body?.cancel();
  });

  it('makes the seeded password single-use', async () => {
    await changePassword(TEST_ADMIN.password, NEW_PASSWORD);

    const replay = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: TEST_ADMIN,
    });
    expect(replay.statusCode).toBe(401);
  });

  it('does not lift the block when the "new" password is the seeded one', async () => {
    const changed = await changePassword(TEST_ADMIN.password, TEST_ADMIN.password);
    expect(changed.statusCode).toBe(400);

    const response = await ctx.app.inject({
      method: 'GET',
      url: '/api/credentials',
      headers: { cookie },
    });
    expect(response.statusCode).toBe(403);
  });
});
