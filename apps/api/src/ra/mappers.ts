import type {
  IRaAchievement,
  IRaCompletionPage,
  IRaConsole,
  IRaGameAchievement,
  IRaGameProgress,
  IRaUserSummary,
  TRaAchievementType,
  TRaAwardKind,
} from './types.ts';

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

/**
 * The four values observed on live data, plus the unclassified majority.
 * Anything unrecognised collapses to null rather than being passed through, so
 * a new upstream category cannot leak into a typed column.
 */
const ACHIEVEMENT_TYPES = new Set(['progression', 'win_condition', 'missable']);

function toAchievementType(value: unknown): TRaAchievementType {
  return typeof value === 'string' && ACHIEVEMENT_TYPES.has(value)
    ? (value as TRaAchievementType)
    : null;
}

function mapGameAchievement(raw: Record<string, unknown>): IRaGameAchievement | null {
  const achievementId = toNumber(raw.ID, 0);
  if (achievementId === 0) return null;

  return {
    achievementId,
    title: toText(raw.Title),
    description: toText(raw.Description),
    points: toNumber(raw.Points),
    trueRatio: toNumber(raw.TrueRatio),
    badgeName: toText(raw.BadgeName),
    type: toAchievementType(raw.Type),
    displayOrder: toNumber(raw.DisplayOrder),
    numAwarded: toNumber(raw.NumAwarded),
    numAwardedHardcore: toNumber(raw.NumAwardedHardcore),
    // Absent entirely when the player has not unlocked it, which is how locked
    // achievements are told apart — there is no explicit flag.
    earnedAt: parseRaDate(raw.DateEarned),
    earnedHardcoreAt: parseRaDate(raw.DateEarnedHardcore),
  };
}

const AWARD_KINDS = new Set(['mastered', 'completed', 'beaten-hardcore', 'beaten-softcore']);

function toAwardKind(value: unknown): TRaAwardKind {
  return typeof value === 'string' && AWARD_KINDS.has(value) ? (value as TRaAwardKind) : null;
}

/**
 * One page of `API_GetUserCompletionProgress`.
 *
 * Unlike the achievement feed, this endpoint returns real numbers and ISO 8601
 * timestamps with an explicit offset (`2026-08-15T08:27:52+00:00`), which
 * `parseRaDate` passes straight to `Date` — the space-separated UTC fix-up does
 * not apply here.
 */
export function mapCompletionPage(raw: unknown): IRaCompletionPage {
  if (!raw || typeof raw !== 'object') return { total: 0, entries: [] };
  const source = raw as Record<string, unknown>;

  const rows = Array.isArray(source.Results) ? source.Results : [];
  const entries = rows
    .filter((row): row is Record<string, unknown> => !!row && typeof row === 'object')
    .map((row) => ({
      gameId: toNumber(row.GameID),
      title: toText(row.Title),
      icon: toText(row.ImageIcon),
      consoleId: toNumber(row.ConsoleID),
      consoleName: toText(row.ConsoleName),
      maxPossible: toNumber(row.MaxPossible),
      numAwarded: toNumber(row.NumAwarded),
      numAwardedHardcore: toNumber(row.NumAwardedHardcore),
      highestAwardKind: toAwardKind(row.HighestAwardKind),
      highestAwardDate: parseRaDate(row.HighestAwardDate),
      mostRecentAwardDate: parseRaDate(row.MostRecentAwardedDate),
    }))
    .filter((entry) => entry.gameId !== 0);

  return { total: toNumber(source.Total, entries.length), entries };
}

export function mapConsoles(raw: unknown): IRaConsole[] {
  if (!Array.isArray(raw)) return [];

  return raw
    .filter((row): row is Record<string, unknown> => !!row && typeof row === 'object')
    .map((row) => ({
      consoleId: toNumber(row.ID),
      name: toText(row.Name),
      iconUrl: toText(row.IconURL),
      isGameSystem: row.IsGameSystem !== false,
      active: row.Active !== false,
    }))
    .filter((entry) => entry.consoleId !== 0 && entry.name.length > 0);
}

export function mapGameProgress(gameId: number, raw: Record<string, unknown>): IRaGameProgress {
  const entries = Object.values(
    (raw.Achievements as Record<string, unknown> | undefined) ?? {},
  ).filter((entry): entry is Record<string, unknown> => !!entry && typeof entry === 'object');

  const achievements = entries
    .map(mapGameAchievement)
    .filter((entry): entry is IRaGameAchievement => entry !== null);

  const earned = achievements.filter(
    (entry) => entry.earnedAt !== null || entry.earnedHardcoreAt !== null,
  ).length;

  const locked = achievements
    .filter((entry) => entry.earnedAt === null && entry.earnedHardcoreAt === null)
    .map((entry) => ({
      achievementId: entry.achievementId,
      title: entry.title,
      description: entry.description,
      points: entry.points,
      badgeName: entry.badgeName,
    }));

  return {
    gameId: toNumber(raw.ID, gameId),
    gameTitle: toText(raw.Title),
    gameIcon: toText(raw.ImageIcon),
    consoleId: toNullableNumber(raw.ConsoleID),
    consoleName: typeof raw.ConsoleName === 'string' ? raw.ConsoleName : null,
    earned,
    total: achievements.length,
    numDistinctPlayersCasual: toNumber(raw.NumDistinctPlayersCasual),
    numDistinctPlayersHardcore: toNumber(raw.NumDistinctPlayersHardcore),
    achievements,
    lockedAchievements: locked,
  };
}
