import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { MIGRATIONS } from './migrations.ts';

export type TDatabase = DatabaseSync;

/**
 * Opens the database and brings the schema up to date.
 *
 * We use Node's built-in `node:sqlite` rather than better-sqlite3: it needs no
 * native compilation, which keeps python3/make/g++ out of the Docker build
 * stage and removes the risk of a missing prebuild on every Node upgrade. All
 * access is funnelled through this module so swapping drivers stays cheap.
 */
export function openDatabase(path: string): TDatabase {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });

  const db = new DatabaseSync(path);

  // WAL lets the API keep reading while the poller writes — the whole design
  // assumes a background writer that must never block dashboard requests.
  db.exec('PRAGMA journal_mode = WAL');
  // NORMAL trades a fsync per commit for OS-crash durability we do not need:
  // anything lost is re-fetched by the next poll.
  db.exec('PRAGMA synchronous = NORMAL');
  db.exec('PRAGMA foreign_keys = ON');
  // Bounded on purpose: the 2 GB VPS budget leaves no room for an open-ended
  // page cache. Negative means KiB, so this is 8 MiB.
  db.exec('PRAGMA cache_size = -8000');
  db.exec('PRAGMA busy_timeout = 5000');

  migrate(db);
  return db;
}

function migrate(db: TDatabase): void {
  const row = db.prepare('PRAGMA user_version').get() as { user_version: number };
  const applied = row.user_version;

  for (let version = applied; version < MIGRATIONS.length; version += 1) {
    const sql = MIGRATIONS[version];
    if (!sql) continue;

    db.exec('BEGIN');
    try {
      db.exec(sql);
      // user_version does not accept bound parameters; the value is a loop
      // index, never user input.
      db.exec(`PRAGMA user_version = ${version + 1}`);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw new Error(`Migration ${version + 1} failed: ${(error as Error).message}`);
    }
  }
}

/** Runs `fn` inside a transaction, rolling back on any throw. */
export function transaction<T>(db: TDatabase, fn: () => T): T {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

/** Flushes the WAL back into the main file; called on graceful shutdown. */
export function checkpoint(db: TDatabase): void {
  db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
}
