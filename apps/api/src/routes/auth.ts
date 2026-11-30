import {
  changePasswordBodySchema,
  type IActiveSession,
  type ISessionUser,
  loginBodySchema,
} from '@ra-dashboard/contracts';
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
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
        const parsed = loginBodySchema.safeParse(request.body);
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

        // The annotation is the guarantee, not documentation: this payload and
        // /auth/me are the same contract, and dropping a field here once left
        // the onboarding guard comparing `undefined` to 'missing' — a silent
        // no-op. Typed against the shared schema, that mistake stops the build.
        const sessionUser: ISessionUser = {
          id: user.id,
          login: user.login,
          role: user.role,
          mustChangePassword: user.mustChangePassword === 1,
          raKeyStatus: user.raKeyStatus,
        };
        return sessionUser;
      },
    );

    app.post('/logout', async (request, reply) => {
      if (request.sessionToken) revokeSession(db, request.sessionToken);
      app.clearSessionCookie(reply);
      return reply.code(204).send();
    });

    // `/me` and `/change-password` are the only authenticated routes left open
    // while a password change is pending: the client needs the first to learn
    // it is in that state, and the second to leave it.
    app.get(
      '/me',
      { onRequest: [app.requireAuth], config: { allowPendingPasswordChange: true } },
      async (request) => request.user,
    );

    app.post(
      '/change-password',
      {
        onRequest: [app.requireAuth],
        config: {
          allowPendingPasswordChange: true,
          rateLimit: { max: 10, timeWindow: '15 minutes' },
        },
      },
      (request, reply) => handleChangePassword(db, request, reply),
    );

    app.get('/sessions', { onRequest: [app.requireAuth] }, async (request) => {
      const userId = request.user?.id;
      if (!userId) return [];

      // Built field by field rather than spread-then-blank: the hash must never
      // reach the client, and an explicit list is the only construction where
      // adding a column to ISessionInfo cannot leak one by accident.
      const sessions: IActiveSession[] = listSessions(db, userId).map((session) => ({
        createdAt: session.createdAt,
        lastSeenAt: session.lastSeenAt,
        expiresAt: session.expiresAt,
        ip: session.ip,
        userAgent: session.userAgent,
        current: request.sessionToken
          ? isCurrentSession(session.tokenHash, request.sessionToken)
          : false,
      }));
      return sessions;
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
  const parsed = changePasswordBodySchema.safeParse(request.body);
  if (!parsed.success) return reply.code(400).send({ message: 'Invalid request' });

  const userId = request.user?.id;
  if (!userId) return reply.code(401).send({ message: 'Authentication required' });

  const result = await changeUserPassword(
    db,
    userId,
    parsed.data.currentPassword,
    parsed.data.newPassword,
  );

  if (result.ok) {
    // Every session is gone by now, this one included. Issuing a fresh token
    // keeps the caller signed in without keeping the cookie that may have
    // leaked; the browser swaps it in from this very response.
    const { token } = createSession(db, userId, request.ip, request.headers['user-agent'] ?? null);
    request.server.setSessionCookie(reply, token);
    request.log.info({ userId }, 'password changed; session rotated');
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
