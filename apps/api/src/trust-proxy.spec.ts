import { afterEach, describe, expect, it } from 'vitest';
import { SESSION_COOKIE } from './auth/sessions.ts';
import { createTestContext, type ITestContext, TEST_ADMIN } from './test/harness.ts';

/** The shipped chain: client → host nginx → web container → API. */
const WEB_CONTAINER = '172.18.0.3';
const HOST_NGINX = '172.18.0.1';
const CLIENT = '203.0.113.7';

/** What the API receives once both nginx layers have appended their peer. */
function forwardedFor(clientWrote: string | null, client = CLIENT): string {
  return [clientWrote, client, HOST_NGINX].filter(Boolean).join(', ');
}

describe('client address behind the proxies', () => {
  let ctx: ITestContext;

  afterEach(async () => {
    await ctx.close();
  });

  function attemptLogin(xff: string, password = TEST_ADMIN.password) {
    return ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      remoteAddress: WEB_CONTAINER,
      headers: { 'x-forwarded-for': xff },
      payload: { login: TEST_ADMIN.login, password },
    });
  }

  /** `request.ip` as the app recorded it: each session stores its login address. */
  async function recordedIp(xff: string): Promise<unknown> {
    const login = await attemptLogin(xff);
    const cookie = login.cookies.find((entry) => entry.name === SESSION_COOKIE);
    const sessions = await ctx.app.inject({
      method: 'GET',
      url: '/api/auth/sessions',
      headers: { cookie: `${SESSION_COOKIE}=${cookie?.value}` },
    });
    return (sessions.json() as Array<{ ip: unknown }>)[0]?.ip;
  }

  it('takes the client two hops back, ignoring what the client prepended', async () => {
    ctx = await createTestContext({ trustProxyHops: 2 });

    expect(await recordedIp(forwardedFor('1.2.3.4'))).toBe(CLIENT);
  });

  it('keeps limiting a client that rotates a spoofed leftmost entry', async () => {
    ctx = await createTestContext({ trustProxyHops: 2 });

    const codes: number[] = [];
    for (let i = 0; i < 7; i += 1) {
      const response = await attemptLogin(forwardedFor(`10.0.0.${i}`), 'wrong-password');
      codes.push(response.statusCode);
    }

    // Under `trustProxy: true` each spoofed entry was a fresh key, so every one
    // of these reached Argon2 and the limit never tripped.
    expect(codes.filter((code) => code === 401)).toHaveLength(5);
    expect(codes.slice(5)).toEqual([429, 429]);

    // The key is the client, not the proxy: someone else is not caught by it.
    const otherClient = await attemptLogin(forwardedFor(null, '198.51.100.9'), 'wrong-password');
    expect(otherClient.statusCode).toBe(401);
  });

  it('trusts no forwarded entry unless hops are configured', async () => {
    ctx = await createTestContext();

    expect(await recordedIp(forwardedFor('1.2.3.4'))).toBe(WEB_CONTAINER);
  });
});
