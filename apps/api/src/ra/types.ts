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

export interface IRaGameProgress {
  gameId: number;
  gameTitle: string;
  gameIcon: string;
  earned: number;
  total: number;
  lockedAchievements: Array<{
    achievementId: number;
    title: string;
    description: string;
    points: number;
    badgeName: string;
  }>;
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
  /** Validates a username/key pair during onboarding. */
  verifyCredentials(username: string, apiKey: string): Promise<boolean>;
}
