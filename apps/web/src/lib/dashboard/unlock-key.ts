/**
 * The identity of an unlock, as opposed to the identity of a row.
 *
 * A single unlock reaches the browser through two doors: the snapshot, which
 * carries `achievements.id`, and the SSE stream, which carries `events.id`.
 * Those are two independent autoincrement sequences, so neither one identifies
 * an unlock on its own — and using them interchangeably (as `ITickerEntry.eventId`
 * once did) eventually hands the live feed two entries with the same key, which
 * Svelte rejects outright.
 *
 * The triple below is the same one the database declares as the natural key of
 * an unlock — `UNIQUE (ra_account_id, ra_achievement_id, hardcore)` in
 * `apps/api/src/poller/ingest.ts`. Hardcore is part of it because the same
 * achievement can be earned twice, once per mode, and those are two distinct
 * unlocks with two distinct rows.
 */

export interface IUnlockIdentity {
  accountId: number;
  achievementId: number;
  hardcore: boolean;
}

export function unlockKey({ accountId, achievementId, hardcore }: IUnlockIdentity): string {
  return `${accountId}:${achievementId}:${hardcore ? 'h' : 's'}`;
}
