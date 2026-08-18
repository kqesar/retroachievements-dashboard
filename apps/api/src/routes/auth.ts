import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { changeUserPassword } from '../auth/account-service.ts';
import { hashPassword, needsRehash, verifyPassword } from '../auth/password.ts';
import {
  createSession,
  isCurrentSession,
  listSessions,
  revokeAllSessions,
  revokeSession,
} from '../auth/sessions.ts';
import type { TDatabase } from '../db/index.ts';

const loginSchema = z.object({
  login: z.string().min(1).max(64),
  password: z.string().min(1).max(256),
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(256),
  newPassword: z.string().min(1).max(256),
});

interface IUserRow {
  id: number;
  login: string;
  passwordHash: string;
  role: 'admin' | 'user';
  mustChangePassword: number;
  raKeyStatus: 'missing' | 'valid' | 'invalid';
}

export function authRoutes(db: TDatabase): FastifyPluginAsync {
  return async (app) => {
    app.post(
      '/login',
      {
        config: {
          // Argon2 costs real CPU on a single vCore, so this limit protects the
          // box as much as it slows credential stuffing.
          rateLimit: { max: 5, timeWindow: '15 minutes' },
        },
      },
      async (request, reply) => {
        const parsed = loginSchema.safeParse(request.body);
        if (!parsed.success) return reply.code(400).send({ message: 'Invalid credentials' });

        const { login, password } = parsed.data;
        const user = db
          .prepare(
            `SELECT id, login, password_hash AS passwordHash, role,
                    must_change_password AS mustChangePassword,
                    ra_key_status AS raKeyStatus
               FROM dashboard_users WHERE login = ?`,
          )
          .get(login) as IUserRow | undefined;

        // Hash against a dummy when the user is unknown, so response time does
        // not reveal whether a login exists.
        const storedHash = user?.passwordHash ?? DUMMY_HASH;
        const passwordOk = await verifyPassword(storedHash, password);

        if (!user || !passwordOk) {
          request.log.warn({ login, ip: request.ip }, 'failed login attempt');
          return reply.code(401).send({ message: 'Invalid credentials' });
        }

        if (needsRehash(user.passwordHash)) {
          const upgraded = await hashPassword(password);
          db.prepare('UPDATE dashboard_users SET password_hash = ? WHERE id = ?').run(
            upgraded,
            user.id,
          );
        }

        const { token } = createSession(
          db,
          user.id,
          request.ip,
          request.headers['user-agent'] ?? null,
        );
        db.prepare('UPDATE dashboard_users SET last_login_at = ? WHERE id = ?').run(
          Date.now(),
          user.id,
        );

        app.setSessionCookie(reply, token);
        request.log.info({ userId: user.id }, 'login succeeded');

        // Must stay shape-identical to what /auth/me returns: the client stores
        // this as its session user, and the onboarding guard reads raKeyStatus
        // off it. Omitting a field here leaves the guard comparing against
        // `undefined`, which silently evaluates to "nothing to do".
        return {
          id: user.id,
          login: user.login,
          role: user.role,
          mustChangePassword: user.mustChangePassword === 1,
          raKeyStatus: user.raKeyStatus,
        };
      },
    );

    app.post('/logout', async (request, reply) => {
      if (request.sessionToken) revokeSession(db, request.sessionToken);
      app.clearSessionCookie(reply);
      return reply.code(204).send();
    });

    app.get('/me', { onRequest: [app.requireAuth] }, async (request) => request.user);

    app.post(
      '/change-password',
      {
        onRequest: [app.requireAuth],
        config: { rateLimit: { max: 10, timeWindow: '15 minutes' } },
      },
      (request, reply) => handleChangePassword(db, request, reply),
    );

    app.get('/sessions', { onRequest: [app.requireAuth] }, async (request) => {
      const userId = request.user?.id;
      if (!userId) return [];

      return listSessions(db, userId).map((session) => ({
        ...session,
        // Never expose the hash itself; the client only needs to know which
        // row is the session it is currently using.
        tokenHash: undefined,
        current: request.sessionToken
          ? isCurrentSession(session.tokenHash, request.sessionToken)
          : false,
      }));
    });

    app.delete('/sessions', { onRequest: [app.requireAuth] }, async (request, reply) => {
      const userId = request.user?.id;
      if (!userId) return reply.code(401).send({ message: 'Authentication required' });

      revokeAllSessions(db, userId, request.sessionToken ?? undefined);
      request.log.info({ userId }, 'all other sessions revoked');
      return reply.code(204).send();
    });
  };
}

/** Kept at module level so it stays readable outside the plugin's nesting. */
async function handleChangePassword(
  db: TDatabase,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const parsed = changePasswordSchema.safeParse(request.body);
  if (!parsed.success) return reply.code(400).send({ message: 'Invalid request' });

  const userId = request.user?.id;
  if (!userId) return reply.code(401).send({ message: 'Authentication required' });

  const result = await changeUserPassword(
    db,
    userId,
    parsed.data.currentPassword,
    parsed.data.newPassword,
    request.sessionToken ?? undefined,
  );

  if (result.ok) {
    request.log.info({ userId }, 'password changed');
    return reply.code(204).send();
  }

  if (result.reason === 'wrong_password') {
    request.log.warn({ userId }, 'failed password change attempt');
    return reply.code(403).send({ message: 'Current password is incorrect' });
  }
  if (result.reason === 'weak_password') {
    return reply.code(400).send({ message: result.message });
  }
  return reply.code(401).send({ message: 'Authentication required' });
}

/**
 * A real Argon2id hash of an unguessable value. Verifying against it burns the
 * same CPU as a genuine check, keeping failed logins constant-time whether or
 * not the account exists.
 */
const DUMMY_HASH =
  '$argon2id$v=19$m=19456,t=2,p=1$Qp2NpWMlb6MKPanF6D0HOQ$YLI5iCJRjijZU5T1l84T28Rz9Qxnqrs2qW2hY0bUJWQ';
