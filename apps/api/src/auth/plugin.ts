import cookie from '@fastify/cookie';
import type { IApiError } from '@ra-dashboard/contracts';
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import type { TConfig } from '../config.ts';
import type { TDatabase } from '../db/index.ts';
import { type ISessionUser, resolveSession, SESSION_COOKIE, SESSION_TTL_MS } from './sessions.ts';

declare module 'fastify' {
  interface FastifyRequest {
    user: ISessionUser | null;
    sessionToken: string | null;
  }
  interface FastifyInstance {
    requireAuth: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
    requireAdmin: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
    setSessionCookie: (reply: FastifyReply, token: string) => void;
    clearSessionCookie: (reply: FastifyReply) => void;
  }
  interface FastifyContextConfig {
    /**
     * Keeps an authenticated route open to a user who still has to replace
     * their password. Only the way out of that state may set it: reading the
     * session and changing the password. Logout needs no flag, as it does not
     * require authentication at all.
     */
    allowPendingPasswordChange?: boolean;
  }
}

interface IAuthPluginOptions {
  db: TDatabase;
  config: TConfig;
}

const PASSWORD_CHANGE_REQUIRED: IApiError = {
  code: 'password_change_required',
  message: 'Password change required',
};

/**
 * Sends the refusal and returns true when the request must stop here.
 *
 * The forced password change is enforced here rather than in the client: a
 * flag the browser merely displays protects nothing, since the seeded password
 * would stay valid for anyone calling the API directly. Every authenticated
 * route goes through this function, so a new route is blocked by default and
 * only an explicit `allowPendingPasswordChange` opens it.
 */
async function rejectUnlessAuthenticated(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<boolean> {
  if (!request.user) {
    await reply.code(401).send({ message: 'Authentication required' });
    return true;
  }
  // Fastify leaves `config` unset on some contexts (404s); absent reads as denied.
  if (request.user.mustChangePassword && !request.routeOptions.config?.allowPendingPasswordChange) {
    await reply.code(403).send(PASSWORD_CHANGE_REQUIRED);
    return true;
  }
  return false;
}

const authPlugin: FastifyPluginAsync<IAuthPluginOptions> = async (app, { db, config }) => {
  await app.register(cookie, { secret: config.sessionSecret });

  app.decorateRequest('user', null);
  app.decorateRequest('sessionToken', null);

  app.addHook('onRequest', async (request) => {
    // Signed cookies detect tampering before we ever touch the database.
    const raw = request.cookies[SESSION_COOKIE];
    if (!raw) return;

    const unsigned = request.unsignCookie(raw);
    if (!unsigned.valid || !unsigned.value) return;

    request.sessionToken = unsigned.value;
    // Read from the database on every request, never cached: that is what lets
    // the forced password change lift on the very next call once cleared.
    request.user = resolveSession(db, unsigned.value);
  });

  app.decorate('requireAuth', async (request: FastifyRequest, reply: FastifyReply) => {
    await rejectUnlessAuthenticated(request, reply);
  });

  app.decorate('requireAdmin', async (request: FastifyRequest, reply: FastifyReply) => {
    if (await rejectUnlessAuthenticated(request, reply)) return;
    if (request.user?.role !== 'admin') {
      await reply.code(403).send({ message: 'Administrator role required' });
    }
  });

  app.decorate('setSessionCookie', (reply: FastifyReply, token: string) => {
    reply.setCookie(SESSION_COOKIE, token, {
      path: '/',
      httpOnly: true,
      // Strict is viable because the SPA and API share an origin behind nginx.
      sameSite: 'strict',
      // In development the dev server is plain HTTP, so Secure would drop it.
      secure: config.nodeEnv === 'production',
      signed: true,
      maxAge: SESSION_TTL_MS / 1000,
    });
  });

  app.decorate('clearSessionCookie', (reply: FastifyReply) => {
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
  });
};

export default fp(authPlugin, { name: 'auth' });
