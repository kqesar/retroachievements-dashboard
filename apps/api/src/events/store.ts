import type { TDatabase } from '../db/index.ts';

export const EVENT_TYPES = [
  'achievement.unlocked',
  'stats.updated',
  'progress.updated',
  'account.added',
  'account.removed',
  'credentials.invalid',
  'poller.status',
  'completion.updated',
] as const;

export type TEventType = (typeof EVENT_TYPES)[number];

export interface IStoredEvent {
  id: number;
  raAccountId: number | null;
  type: TEventType;
  payload: unknown;
  createdAt: number;
}

/**
 * Append-only event log.
 *
 * `events.id` is handed to the browser as the SSE `id:` field, which turns the
 * native `Last-Event-ID` reconnect into a plain `WHERE id > ?` replay. That is
 * the whole reason the log exists as a table rather than an in-memory ring.
 */
export function appendEvent(
  db: TDatabase,
  type: TEventType,
  raAccountId: number | null,
  payload: unknown,
): IStoredEvent {
  const createdAt = Date.now();
  const result = db
    .prepare(
      'INSERT INTO events (ra_account_id, type, payload_json, created_at) VALUES (?, ?, ?, ?)',
    )
    .run(raAccountId, type, JSON.stringify(payload), createdAt);

  return { id: Number(result.lastInsertRowid), raAccountId, type, payload, createdAt };
}

/**
 * Replays events after `sinceId`, restricted to the accounts the caller follows.
 * Filtering here — not only at fan-out — is what stops a reconnect from leaking
 * another user's activity.
 */
export function readEventsSince(
  db: TDatabase,
  dashboardUserId: number,
  sinceId: number,
  limit = 500,
): IStoredEvent[] {
  const rows = db
    .prepare(
      `SELECT e.id, e.ra_account_id AS raAccountId, e.type, e.payload_json AS payloadJson,
              e.created_at AS createdAt
         FROM events e
        WHERE e.id > ?
          AND (e.ra_account_id IS NULL
               OR e.ra_account_id IN (SELECT ra_account_id FROM subscriptions WHERE dashboard_user_id = ?))
        ORDER BY e.id ASC
        LIMIT ?`,
    )
    .all(sinceId, dashboardUserId, limit) as Array<{
    id: number;
    raAccountId: number | null;
    type: TEventType;
    payloadJson: string;
    createdAt: number;
  }>;

  return rows.map((row) => ({
    id: row.id,
    raAccountId: row.raAccountId,
    type: row.type,
    payload: safeParse(row.payloadJson),
    createdAt: row.createdAt,
  }));
}

function safeParse(json: string): unknown {
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
}

export function latestEventId(db: TDatabase): number {
  const row = db.prepare('SELECT COALESCE(MAX(id), 0) AS id FROM events').get() as { id: number };
  return row.id;
}

/** Number of events a user has not acknowledged yet. */
export function countUnread(db: TDatabase, dashboardUserId: number): number {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS count
         FROM events e
        WHERE e.type = 'achievement.unlocked'
          AND e.id > COALESCE((SELECT last_seen_event_id FROM read_markers WHERE dashboard_user_id = ?), 0)
          AND e.ra_account_id IN (SELECT ra_account_id FROM subscriptions WHERE dashboard_user_id = ?)`,
    )
    .get(dashboardUserId, dashboardUserId) as { count: number };
  return row.count;
}

/** Whether an event exists and belongs to the caller's feed (same rule as the replay). */
export function isEventVisibleTo(db: TDatabase, dashboardUserId: number, eventId: number): boolean {
  const row = db
    .prepare(
      `SELECT 1 AS ok
         FROM events e
        WHERE e.id = ?
          AND (e.ra_account_id IS NULL
               OR e.ra_account_id IN (SELECT ra_account_id FROM subscriptions WHERE dashboard_user_id = ?))`,
    )
    .get(eventId, dashboardUserId);
  return row !== undefined;
}

export function getReadMarker(db: TDatabase, dashboardUserId: number): number {
  const row = db
    .prepare('SELECT last_seen_event_id AS id FROM read_markers WHERE dashboard_user_id = ?')
    .get(dashboardUserId) as { id: number } | undefined;
  return row?.id ?? 0;
}

/**
 * Stored server-side rather than in localStorage, so the "last visit" cursor
 * follows the user between devices.
 */
export function setReadMarker(db: TDatabase, dashboardUserId: number, eventId: number): void {
  db.prepare(
    `INSERT INTO read_markers (dashboard_user_id, last_seen_event_id, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(dashboard_user_id) DO UPDATE
       SET last_seen_event_id = MAX(last_seen_event_id, excluded.last_seen_event_id),
           updated_at = excluded.updated_at`,
  ).run(dashboardUserId, eventId, Date.now());
}

/** Bounds the log; achievements themselves are never purged. */
export function purgeOldEvents(db: TDatabase, retentionDays: number): number {
  const cutoff = Date.now() - retentionDays * 24 * 60 * 60 * 1000;
  return Number(db.prepare('DELETE FROM events WHERE created_at < ?').run(cutoff).changes);
}
