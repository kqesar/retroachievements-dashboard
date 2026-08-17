/**
 * Normalised shapes consumed by the poller.
 *
 * The RetroAchievements API returns PascalCase fields and stringly-typed
 * numbers; mapping to these types happens in `mappers.ts` so that no upstream
 * quirk leaks past the `ra/` boundary.
 */

export interface IRaAchievement {
  achievementId: number;
  title: string;
  description: string;
  points: number;
  badgeName: string;
  gameId: number;
  gameTitle: string;
  gameIcon: string;
  hardcore: boolean;
  earnedAt: Date;
}

export interface IRaUserSummary {
  username: string;
  displayName: string;
  avatarUrl: string;
  pointsHardcore: number;
  pointsSoftcore: number;
  retroPoints: number;
  rank: number | null;
  totalRanked: number | null;
}

/**
 * RetroAchievements classifies achievements into three buckets, plus an
 * unclassified majority. `missable` is the one that matters most to a player:
 * it can be permanently lost in a playthrough, which is exactly what a
 * completionist wants surfaced before it is too late.
 */
export type TRaAchievementType = 'progression' | 'win_condition' | 'missable' | null;

/**
 * One entry of a game's achievement catalogue, with this player's unlock state.
 *
 * The catalogue half (title, points, type, order, award counts) is identical
 * for every player and is stored once; only `earnedAt` / `earnedHardcoreAt`
 * belong to the account the call was made for.
 */
export interface IRaGameAchievement {
  achievementId: number;
  title: string;
  description: string;
  points: number;
  /** RetroAchievements' rarity-weighted score for this achievement. */
  trueRatio: number;
  badgeName: string;
  type: TRaAchievementType;
  displayOrder: number;
  numAwarded: number;
  numAwardedHardcore: number;
  earnedAt: Date | null;
  earnedHardcoreAt: Date | null;
}

export interface IRaGameProgress {
  gameId: number;
  gameTitle: string;
  gameIcon: string;
  consoleId: number | null;
  consoleName: string | null;
  earned: number;
  total: number;
  numDistinctPlayersCasual: number;
  numDistinctPlayersHardcore: number;
  /** The full catalogue, earned and locked alike, in RetroAchievements' order. */
  achievements: IRaGameAchievement[];
  lockedAchievements: Array<{
    achievementId: number;
    title: string;
    description: string;
    points: number;
    badgeName: string;
  }>;
}

/**
 * The award RetroAchievements grants for a game, as a single *highest* value.
 *
 * The hierarchy is mastered > completed > beaten-hardcore > beaten-softcore, so
 * a mastered game reports only `mastered` — it is **not** additionally counted
 * as beaten. Any per-console tally has to say so, or the numbers look wrong.
 */
export type TRaAwardKind = 'mastered' | 'completed' | 'beaten-hardcore' | 'beaten-softcore' | null;

/** One game in a player's library, with the standing they reached on it. */
export interface IRaCompletionEntry {
  gameId: number;
  title: string;
  icon: string;
  consoleId: number;
  consoleName: string;
  maxPossible: number;
  numAwarded: number;
  numAwardedHardcore: number;
  highestAwardKind: TRaAwardKind;
  highestAwardDate: Date | null;
  mostRecentAwardDate: Date | null;
}

export interface IRaCompletionPage {
  /** Total entries available, so the caller knows whether to keep walking. */
  total: number;
  entries: IRaCompletionEntry[];
}

export interface IRaConsole {
  consoleId: number;
  name: string;
  iconUrl: string;
  isGameSystem: boolean;
  active: boolean;
}

/**
 * Every RA call goes through this port. The live implementation talks HTTP; the
 * mock replays fixtures. Keeping the poller behind the interface is what lets
 * the whole real-time path be developed with `RA_MOCK=true` and zero quota use.
 */
export interface IRaClient {
  getUserSummary(username: string, apiKey: string): Promise<IRaUserSummary>;
  getAchievementsEarnedBetween(
    username: string,
    apiKey: string,
    from: Date,
    to: Date,
  ): Promise<IRaAchievement[]>;
  getGameProgress(username: string, apiKey: string, gameId: number): Promise<IRaGameProgress>;
  /** One page of the player's library standing; `count` is capped at 500 upstream. */
  getUserCompletionProgress(
    username: string,
    apiKey: string,
    offset: number,
    count: number,
  ): Promise<IRaCompletionPage>;
  /** The console reference list. Global data — any valid key returns the same. */
  getConsoles(apiKey: string): Promise<IRaConsole[]>;
  /** Validates a username/key pair during onboarding. */
  verifyCredentials(username: string, apiKey: string): Promise<boolean>;
}
