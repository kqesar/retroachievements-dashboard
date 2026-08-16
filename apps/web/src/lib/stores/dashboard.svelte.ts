import {
  dashboardApi,
  type IAchievement,
  type IGameProgress,
  type IPlayerCard,
} from '../api/endpoints.ts';
import { playUnlockChime } from '../sound.ts';

export interface ITickerEntry extends IAchievement {
  /** Event id, so the ticker can key on something stable. */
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

const MAX_TICKER_ENTRIES = 40;

let players = $state<IPlayerCard[]>([]);
let ticker = $state<ITickerEntry[]>([]);
let progress = $state<IGameProgress[]>([]);
let locked = $state<Record<number, ILockedAchievement[]>>({});
let unreadCount = $state(0);
let connection = $state<TConnectionState>('idle');
let flashing = $state<Set<number>>(new Set());

let source: EventSource | null = null;
let latestEventId = 0;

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
  get unreadCount() {
    return unreadCount;
  },
  get connection() {
    return connection;
  },
  lockedFor: (gameId: number) => locked[gameId] ?? [],
  isFlashing: (accountId: number) => flashing.has(accountId),
};

export async function loadSnapshot(): Promise<void> {
  const snapshot = await dashboardApi.snapshot();

  players = snapshot.players;
  progress = snapshot.gameProgress;
  unreadCount = snapshot.unreadCount;
  latestEventId = snapshot.latestEventId;
  ticker = snapshot.recentAchievements.map((achievement) => ({
    ...achievement,
    eventId: achievement.id,
  }));
}

/**
 * Opens the stream from the snapshot's event id.
 *
 * Passing `since` closes the window between reading the snapshot and
 * subscribing: anything that lands in between is replayed rather than lost.
 * On later reconnects the browser sends `Last-Event-ID` by itself.
 */
export function connectStream(): void {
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

export function disconnectStream(): void {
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
    id: envelope.id,
    eventId: envelope.id,
    accountId: envelope.raAccountId,
    username: account?.username ?? '',
  };

  ticker = [entry, ...ticker].slice(0, MAX_TICKER_ENTRIES);
  unreadCount += 1;

  if (isLive) {
    playUnlockChime();
    flash(envelope.raAccountId);
  }
}

function handleStats(event: MessageEvent<string>): void {
  const envelope =
    parse<
      Pick<
        IPlayerCard,
        'pointsHardcore' | 'pointsSoftcore' | 'retroPoints' | 'rank' | 'totalRanked'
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

export async function acknowledgeCatchUp(): Promise<void> {
  const result = await dashboardApi.acknowledge();
  unreadCount = result.unreadCount;
}

export function setPlayers(next: IPlayerCard[]): void {
  players = next;
}
