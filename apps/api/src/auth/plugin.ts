import cookie from '@fastify/cookie';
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
}

interface IAuthPluginOptions {
  db: TDatabase;
  config: TConfig;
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
    request.user = resolveSession(db, unsigned.value);
  });

  app.decorate('requireAuth', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!request.user) {
      await reply.code(401).send({ message: 'Authentication required' });
    }
  });

  app.decorate('requireAdmin', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!request.user) {
      await reply.code(401).send({ message: 'Authentication required' });
      return;
    }
    if (request.user.role !== 'admin') {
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
