import type { IRaAchievement, IRaGameProgress, IRaUserSummary } from './types.ts';

/**
 * The RetroAchievements API mixes PascalCase keys with stringly-typed numbers
 * and dates. Normalising here keeps every upstream quirk from leaking past the
 * `ra/` boundary — the poller and the database only ever see clean types.
 */

function toNumber(value: unknown, fallback = 0): number {
  const parsed = typeof value === 'number' ? value : Number.parseInt(String(value ?? ''), 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function toNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = typeof value === 'number' ? value : Number.parseInt(String(value), 10);
  return Number.isFinite(parsed) ? parsed : null;
}

function toText(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

/**
 * Dates arrive as "YYYY-MM-DD HH:MM:SS" in UTC without any zone marker, which
 * JavaScript would otherwise read as local time and shift by hours.
 */
export function parseRaDate(value: unknown): Date | null {
  if (typeof value !== 'string' || value.length === 0) return null;

  const normalised = value.includes('T') ? value : `${value.replace(' ', 'T')}Z`;
  const date = new Date(normalised);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function mapAchievement(raw: unknown): IRaAchievement | null {
  if (!raw || typeof raw !== 'object') return null;
  const source = raw as Record<string, unknown>;

  const achievementId = toNumber(source.AchievementID, 0);
  const earnedAt = parseRaDate(source.Date);
  if (achievementId === 0 || !earnedAt) return null;

  return {
    achievementId,
    title: toText(source.Title),
    description: toText(source.Description),
    points: toNumber(source.Points),
    badgeName: toText(source.BadgeName),
    gameId: toNumber(source.GameID),
    gameTitle: toText(source.GameTitle),
    gameIcon: toText(source.GameIcon),
    hardcore: toNumber(source.HardcoreMode) === 1,
    earnedAt,
  };
}

export function mapUserSummary(
  username: string,
  profile: Record<string, unknown>,
  rank: Record<string, unknown>,
): IRaUserSummary {
  return {
    username: toText(profile.User, username),
    displayName: toText(profile.User, username),
    avatarUrl: toText(profile.UserPic),
    pointsHardcore: toNumber(profile.TotalPoints),
    pointsSoftcore: toNumber(profile.TotalSoftcorePoints),
    retroPoints: toNumber(profile.TotalTruePoints),
    // GetUserRankAndScore has used both spellings across versions.
    rank: toNullableNumber(rank.Rank ?? rank.UserRank),
    totalRanked: toNullableNumber(rank.TotalRanked ?? rank.NumRanked),
  };
}

export function mapGameProgress(gameId: number, raw: Record<string, unknown>): IRaGameProgress {
  const achievements = Object.values(
    (raw.Achievements as Record<string, unknown> | undefined) ?? {},
  ).filter((entry): entry is Record<string, unknown> => !!entry && typeof entry === 'object');

  const earned = achievements.filter(
    (entry) => entry.DateEarned || entry.DateEarnedHardcore,
  ).length;

  const locked = achievements
    .filter((entry) => !entry.DateEarned && !entry.DateEarnedHardcore)
    .map((entry) => ({
      achievementId: toNumber(entry.ID),
      title: toText(entry.Title),
      description: toText(entry.Description),
      points: toNumber(entry.Points),
      badgeName: toText(entry.BadgeName),
    }))
    .filter((entry) => entry.achievementId !== 0);

  return {
    gameId: toNumber(raw.ID, gameId),
    gameTitle: toText(raw.Title),
    gameIcon: toText(raw.ImageIcon),
    earned,
    total: achievements.length,
    lockedAchievements: locked,
  };
}
