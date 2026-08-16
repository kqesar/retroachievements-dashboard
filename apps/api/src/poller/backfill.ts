const DAY = 24 * 60 * 60 * 1000;
/** Re-scan a little before the last known achievement to absorb clock skew. */
const OVERLAP_MS = 5 * 60 * 1000;

export interface IBackfillOptions {
  seedWindowDays: number;
  backfillChunkDays: number;
  backfillMaxChunks: number;
}

export interface IWindow {
  from: Date;
  to: Date;
}

export interface IBackfillPlan {
  windows: IWindow[];
  /** True when the gap exceeded `backfillMaxChunks` and was clipped. */
  truncated: boolean;
  /** True for a never-polled account: no notifications should fire. */
  isSeed: boolean;
}

/**
 * Plans the time windows to request for one account.
 *
 * Two cases behave very differently, and conflating them was a real bug in the
 * first draft of this project:
 *
 * - **Seeding** a newly tracked account looks back a bounded window, because
 *   nobody wants years of history replayed as "new".
 * - **Filling a gap** on a known account has *no* limit in duration. Capping it
 *   at a few days would silently lose history when someone returns after six
 *   months — exactly the scenario this app exists to handle. The gap is walked
 *   in chunks instead, which keeps each request small.
 */
export function planBackfill(
  lastAchievementAt: number | null,
  now: number,
  options: IBackfillOptions,
): IBackfillPlan {
  const chunkMs = options.backfillChunkDays * DAY;

  if (lastAchievementAt === null) {
    const from = now - options.seedWindowDays * DAY;
    return {
      windows: splitIntoChunks(from, now, chunkMs, options.backfillMaxChunks).windows,
      truncated: false,
      isSeed: true,
    };
  }

  const from = Math.max(0, lastAchievementAt - OVERLAP_MS);
  if (from >= now) return { windows: [], truncated: false, isSeed: false };

  const { windows, truncated } = splitIntoChunks(from, now, chunkMs, options.backfillMaxChunks);
  return { windows, truncated, isSeed: false };
}

function splitIntoChunks(
  fromMs: number,
  toMs: number,
  chunkMs: number,
  maxChunks: number,
): { windows: IWindow[]; truncated: boolean } {
  const windows: IWindow[] = [];
  let cursor = fromMs;

  while (cursor < toMs && windows.length < maxChunks) {
    const end = Math.min(cursor + chunkMs, toMs);
    windows.push({ from: new Date(cursor), to: new Date(end) });
    cursor = end;
  }

  return { windows, truncated: cursor < toMs };
}
