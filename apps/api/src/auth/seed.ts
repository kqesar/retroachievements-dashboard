import type { FastifyBaseLogger } from 'fastify';
import type { TConfig } from '../config.ts';
import type { TDatabase } from '../db/index.ts';
import { hashPassword } from './password.ts';

/**
 * Creates the bootstrap administrator on an empty database.
 *
 * There is no public sign-up: every other account is created by an admin. The
 * seeded account is flagged `must_change_password`, so the value that came from
 * the environment is only ever a one-shot credential.
 */
export async function seedAdmin(
  db: TDatabase,
  config: TConfig,
  log: FastifyBaseLogger,
): Promise<void> {
  const { count } = db.prepare('SELECT COUNT(*) AS count FROM dashboard_users').get() as {
    count: number;
  };

  if (count > 0) return;

  db.prepare(
    `INSERT INTO dashboard_users (login, password_hash, role, must_change_password, created_at)
     VALUES (?, ?, 'admin', 1, ?)`,
  ).run(config.adminLogin, await hashPassword(config.adminPassword), Date.now());

  log.info(
    { login: config.adminLogin },
    'seeded bootstrap administrator; password change is required at first login',
  );
}
