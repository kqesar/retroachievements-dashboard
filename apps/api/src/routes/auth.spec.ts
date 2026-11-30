import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SESSION_COOKIE } from '../auth/sessions.ts';
import { createTestContext, createUser, type ITestContext, TEST_ADMIN } from '../test/harness.ts';

describe('auth routes', () => {
  let ctx: ITestContext;

  beforeEach(async () => {
    ctx = await createTestContext();
  });

  afterEach(async () => {
    await ctx.close();
  });

  it('issues a signed, http-only session cookie on a valid login', async () => {
    const response = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: TEST_ADMIN,
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ login: TEST_ADMIN.login, role: 'admin' });

    const cookie = response.cookies.find((entry) => entry.name === SESSION_COOKIE);
    expect(cookie).toBeDefined();
    expect(cookie?.httpOnly).toBe(true);
    expect(cookie?.sameSite?.toLowerCase()).toBe('strict');
    // The signature is appended after a dot; an unsigned token would be
    // accepted by a tampering client.
    expect(cookie?.value).toContain('.');
  });

  // The client keeps whatever /login returns as its session user, so any field
  // /me carries and /login drops reads as `undefined` until the next reload.
  // That is how the onboarding guard came to skip users with no RA key: it
  // compared `undefined === 'missing'`. Comparing the two payloads catches the
  // whole class, where a partial matcher on either one does not.
  it('returns the same session shape from /login and /me', async () => {
    const login = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: TEST_ADMIN,
    });

    const cookie = login.cookies.find((entry) => entry.name === SESSION_COOKIE);
    const me = await ctx.app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie: `${SESSION_COOKIE}=${cookie?.value}` },
    });

    expect(login.json()).toEqual(me.json());
    expect(login.json()).toHaveProperty('raKeyStatus', 'missing');
  });

  it('rejects a wrong password without revealing whether the login exists', async () => {
    const unknownUser = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { login: 'no-such-user', password: 'whatever-password' },
    });
    const wrongPassword = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { login: TEST_ADMIN.login, password: 'definitely-wrong' },
    });

    expect(unknownUser.statusCode).toBe(401);
    expect(wrongPassword.statusCode).toBe(401);
    expect(unknownUser.json()).toEqual(wrongPassword.json());
  });

  it('refuses protected routes without a session', async () => {
    const response = await ctx.app.inject({ method: 'GET', url: '/api/auth/me' });
    expect(response.statusCode).toBe(401);
  });

  it('refuses a session cookie whose signature does not match', async () => {
    const response = await ctx.app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie: `${SESSION_COOKIE}=forged-token.forged-signature` },
    });

    expect(response.statusCode).toBe(401);
  });

  it('resolves the current user from the session cookie', async () => {
    const cookie = await ctx.login();

    const response = await ctx.app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ login: TEST_ADMIN.login, role: 'admin' });
  });

  it('invalidates the session server-side on logout', async () => {
    const cookie = await ctx.login();

    const logout = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { cookie },
    });
    expect(logout.statusCode).toBe(204);

    // Replaying the very same cookie must now fail: revocation has to delete the
    // session row, not merely clear the cookie in the browser.
    const replayed = await ctx.app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie },
    });
    expect(replayed.statusCode).toBe(401);
  });

  it('rate-limits repeated failed logins from the same ip', async () => {
    const attempt = () =>
      ctx.app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { login: TEST_ADMIN.login, password: 'wrong-password' },
      });

    const codes: number[] = [];
    for (let i = 0; i < 7; i += 1) {
      codes.push((await attempt()).statusCode);
    }

    // Five attempts are allowed per 15 minutes; the rest must be turned away
    // before Argon2 burns CPU on them.
    expect(codes.filter((code) => code === 401)).toHaveLength(5);
    expect(codes.filter((code) => code === 429).length).toBeGreaterThan(0);
  });

  it('revokes other sessions but keeps the caller signed in', async () => {
    await createUser(ctx.db, 'second', 'second-user-password');

    const first = await ctx.login();
    const second = await ctx.login();

    const revoked = await ctx.app.inject({
      method: 'DELETE',
      url: '/api/auth/sessions',
      headers: { cookie: second },
    });
    expect(revoked.statusCode).toBe(204);

    const caller = await ctx.app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie: second },
    });
    const other = await ctx.app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie: first },
    });

    expect(caller.statusCode).toBe(200);
    expect(other.statusCode).toBe(401);
  });

  it('rotates the caller’s session on a password change and revokes every other one', async () => {
    const other = await ctx.login();
    const caller = await ctx.login();

    const changed = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/change-password',
      headers: { cookie: caller },
      payload: { currentPassword: TEST_ADMIN.password, newPassword: 'a-brand-new-password' },
    });
    expect(changed.statusCode).toBe(204);

    const issued = changed.cookies.find((entry) => entry.name === SESSION_COOKIE);
    expect(issued?.httpOnly).toBe(true);
    const fresh = `${SESSION_COOKIE}=${issued?.value}`;
    expect(fresh).not.toBe(caller);

    const me = (cookie: string) =>
      ctx.app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie } });

    // The caller's old token must die too: it is the one most likely to have
    // leaked, and keeping it would leave a stolen cookie valid.
    expect((await me(caller)).statusCode).toBe(401);
    expect((await me(other)).statusCode).toBe(401);
    expect((await me(fresh)).statusCode).toBe(200);
  });

  it('never exposes a session token hash through the sessions list', async () => {
    const cookie = await ctx.login();

    const response = await ctx.app.inject({
      method: 'GET',
      url: '/api/auth/sessions',
      headers: { cookie },
    });

    expect(response.statusCode).toBe(200);
    const sessions = response.json() as Array<Record<string, unknown>>;
    expect(sessions).toHaveLength(1);
    expect(sessions[0]?.tokenHash).toBeUndefined();
    expect(sessions[0]?.current).toBe(true);
  });
});
