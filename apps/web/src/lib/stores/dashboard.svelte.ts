import {
  dashboardApi,
  type IAchievement,
  type IGameProgress,
  type IPlayerCard,
  type IStandingSummary,
} from '../api/endpoints.ts';
import { shouldAutoAcknowledge } from '../dashboard/live-seen.ts';
import { unlockKey } from '../dashboard/unlock-key.ts';
import { isBackgrounded, notifyUnlock } from '../notifications.ts';
import { navigate } from '../router/router.svelte.ts';
import { playUnlockChime } from '../sound.ts';

/**
 * One line of the live feed.
 *
 * `id` is deliberately absent. The same unlock arrives through the snapshot as
 * an `achievements.id` and through the stream as an `events.id` — two unrelated
 * sequences — so a single `id` field on this type is a trap: whichever one is
 * stored, half the entries carry the wrong kind of number. `key` identifies the
 * unlock (see `unlock-key.ts`); `eventId` is only ever the stream cursor.
 */
export interface ITickerEntry extends Omit<IAchievement, 'id'> {
  /** Natural identity of the unlock, stable on both sides of the boundary. */
  key: string;
  /** Position in the event log; 0 for entries that came from the snapshot. */
  eventId: number;
}

export interface ILockedAchievement {
  achievementId: number;
  title: string;
  description: string;
  points: number;
  badgeName: string;
}

type TConnectionState = 'idle' | 'connecting' | 'live' | 'reconnecting';
type TSnapshotState = 'idle' | 'loading' | 'ready' | 'failed';

const MAX_TICKER_ENTRIES = 40;

let players = $state<IPlayerCard[]>([]);
let ticker = $state<ITickerEntry[]>([]);
let progress = $state<IGameProgress[]>([]);
let locked = $state<Record<number, ILockedAchievement[]>>({});
let standing = $state<IStandingSummary[]>([]);
let unreadCount = $state(0);
let connection = $state<TConnectionState>('idle');
let status = $state<TSnapshotState>('idle');
let flashing = $state<Set<number>>(new Set());

let source: EventSource | null = null;
let latestEventId = 0;
let loading: Promise<void> | null = null;

export const dashboard = {
  get players() {
    return players;
  },
  get ticker() {
    return ticker;
  },
  get progress() {
    return progress;
  },
  /** Collapsed library figures per account, from the snapshot. */
  standingFor: (accountId: number) =>
    standing.find((entry) => entry.accountId === accountId) ?? null,
  get unreadCount() {
    return unreadCount;
  },
  get connection() {
    return connection;
  },
  /** Snapshot lifecycle, so any screen can render loading and error states. */
  get status() {
    return status;
  },
  /** The viewer's own RA account, or null before the snapshot lands. */
  get primaryAccountId() {
    return players.find((player) => player.isPrimary)?.accountId ?? null;
  },
  lockedFor: (gameId: number) => locked[gameId] ?? [],
  isFlashing: (accountId: number) => flashing.has(accountId),
};

/**
 * Loads the snapshot and opens the stream, once per session.
 *
 * Ownership sits above the router (see `App.svelte`) rather than in the
 * dashboard screen. When the screen owned it, navigating to any other route
 * unmounted it and closed the EventSource — which would have made a live
 * per-game view impossible, and already meant the catch-up badge went stale
 * everywhere else.
 *
 * Idempotent: concurrent callers share the in-flight promise, and a stream that
 * is already open is left alone.
 */
export function ensureDashboardLoaded(): Promise<void> {
  if (loading) return loading;

  status = 'loading';
  loading = dashboardApi
    .snapshot()
    .then((snapshot) => {
      players = snapshot.players;
      progress = snapshot.gameProgress;
      standing = snapshot.standing ?? [];
      unreadCount = snapshot.unreadCount;
      latestEventId = snapshot.latestEventId;
      ticker = snapshot.recentAchievements.map(({ id: _rowId, ...achievement }) => ({
        ...achievement,
        key: unlockKey(achievement),
        // These predate the stream this tab is about to open, so they hold no
        // position in it. Claiming one would mute every announcement whose
        // event id happens to be smaller.
        eventId: 0,
      }));
      status = 'ready';

      // Only after the snapshot, so the stream resumes from its event id and
      // nothing that lands in between is lost.
      connectStream();
    })
    .catch((error: unknown) => {
      status = 'failed';
      // Cleared so a later visit can retry rather than resolving instantly to
      // the same failure.
      loading = null;
      throw error;
    });

  return loading;
}

/**
 * Drops everything on sign-out.
 *
 * Without this, a second user signing in on the same tab would briefly see the
 * previous user's players and feed — the module-level state outlives the
 * component tree.
 */
export function resetDashboard(): void {
  disconnectStream();
  players = [];
  ticker = [];
  progress = [];
  standing = [];
  locked = {};
  unreadCount = 0;
  status = 'idle';
  flashing = new Set();
  latestEventId = 0;
  loading = null;
}

/**
 * Opens the stream from the snapshot's event id.
 *
 * Private to this module: the lifecycle belongs to `ensureDashboardLoaded` and
 * `resetDashboard`, so no screen can open or close it on its own.
 *
 * Passing `since` closes the window between reading the snapshot and
 * subscribing: anything that lands in between is replayed rather than lost.
 * On later reconnects the browser sends `Last-Event-ID` by itself.
 */
function connectStream(): void {
  if (source) return;

  connection = 'connecting';
  source = new EventSource(`/api/stream?since=${latestEventId}`);

  source.addEventListener('open', () => {
    connection = 'live';
  });

  source.addEventListener('error', () => {
    // EventSource reconnects on its own; surfacing the state is enough.
    connection = 'reconnecting';
  });

  source.addEventListener('achievement.unlocked', (event) =>
    handleUnlock(event as MessageEvent<string>),
  );
  source.addEventListener('stats.updated', (event) => handleStats(event as MessageEvent<string>));
  source.addEventListener('progress.updated', (event) =>
    handleProgress(event as MessageEvent<string>),
  );
}

function disconnectStream(): void {
  source?.close();
  source = null;
  connection = 'idle';
}

interface IEnvelope<T> {
  id: number;
  raAccountId: number | null;
  createdAt: number;
  payload: T;
}

function parse<T>(event: MessageEvent<string>): IEnvelope<T> | null {
  try {
    return JSON.parse(event.data) as IEnvelope<T>;
  } catch {
    return null;
  }
}

function handleUnlock(event: MessageEvent<string>): void {
  const envelope = parse<Omit<IAchievement, 'id' | 'accountId' | 'username'>>(event);
  if (!envelope || envelope.raAccountId === null) return;

  // Replayed backlog must not ring: those belong to the catch-up screen, not to
  // a burst of notifications. Only events newer than the snapshot are "live".
  const isLive = envelope.id > latestEventId;
  latestEventId = Math.max(latestEventId, envelope.id);

  const account = players.find((player) => player.accountId === envelope.raAccountId);
  const entry: ITickerEntry = {
    ...envelope.payload,
    eventId: envelope.id,
    accountId: envelope.raAccountId,
    username: account?.username ?? '',
    key: unlockKey({ ...envelope.payload, accountId: envelope.raAccountId }),
  };

  // Filtered, not just prepended: a reconnect replays from `Last-Event-ID`, and
  // an overlapping window would otherwise list the same unlock twice.
  ticker = [entry, ...ticker.filter((existing) => existing.key !== entry.key)].slice(
    0,
    MAX_TICKER_ENTRIES,
  );

  if (shouldAutoAcknowledge({ isLive, watching: !isBackgrounded(), unreadCount })) {
    void acknowledgeWatched(envelope.id);
  } else {
    unreadCount += 1;
  }

  if (isLive) {
    playUnlockChime();
    flash(envelope.raAccountId);
    // Same `isLive` gate as the chime, for the same reason: a replayed backlog
    // belongs to the catch-up screen, not to a burst of banners.
    notifyUnlock(
      // Repeating your own name back at you is noise; everyone else's name is
      // the only way to tell whose unlock the banner is about.
      { ...entry, username: account?.isPrimary ? '' : entry.username },
      () => navigate(`/player/${entry.accountId}/game/${entry.gameId}`),
    );
  }
}

function handleStats(event: MessageEvent<string>): void {
  const envelope =
    parse<
      Pick<
        IPlayerCard,
        | 'displayName'
        | 'avatarUrl'
        | 'pointsHardcore'
        | 'pointsSoftcore'
        | 'retroPoints'
        | 'rank'
        | 'totalRanked'
      >
    >(event);
  if (!envelope || envelope.raAccountId === null) return;

  latestEventId = Math.max(latestEventId, envelope.id);
  players = players.map((player) =>
    player.accountId === envelope.raAccountId ? { ...player, ...envelope.payload } : player,
  );
}

function handleProgress(event: MessageEvent<string>): void {
  const envelope = parse<IGameProgress & { lockedAchievements: ILockedAchievement[] }>(event);
  if (!envelope || envelope.raAccountId === null) return;

  latestEventId = Math.max(latestEventId, envelope.id);
  const { lockedAchievements, ...rest } = envelope.payload;
  const updated: IGameProgress = { ...rest, accountId: envelope.raAccountId };

  // Progress is keyed by (account, game) server-side, so the replacement must
  // match on both. Filtering on gameId alone dropped every other tracked
  // player's row for that game as soon as two of them played the same title.
  progress = [
    updated,
    ...progress.filter(
      (entry) => entry.accountId !== updated.accountId || entry.gameId !== updated.gameId,
    ),
  ];
  locked = { ...locked, [updated.gameId]: lockedAchievements ?? [] };
}

function flash(accountId: number): void {
  flashing = new Set([...flashing, accountId]);
  setTimeout(() => {
    const next = new Set(flashing);
    next.delete(accountId);
    flashing = next;
  }, 2500);
}

/**
 * Moves the server-side marker to an unlock the user just watched arrive.
 *
 * The response's `unreadCount` is deliberately ignored: it can predate an event
 * that landed while the request was in flight, and overwriting the local count
 * with it would erase that event's banner. On failure the unlock falls back to
 * counting as missed, which is what it would have been before.
 */
async function acknowledgeWatched(eventId: number): Promise<void> {
  try {
    await dashboardApi.acknowledge(eventId);
  } catch {
    unreadCount += 1;
  }
}

export async function acknowledgeCatchUp(): Promise<void> {
  const result = await dashboardApi.acknowledge();
  unreadCount = result.unreadCount;
}
