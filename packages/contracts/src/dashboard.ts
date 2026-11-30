import { z } from 'zod/mini';
import { timestampSchema } from './common.ts';

export const playerCardSchema = z.object({
  accountId: z.number(),
  username: z.string(),
  displayName: z.nullable(z.string()),
  avatarUrl: z.nullable(z.string()),
  isPrimary: z.boolean(),
  pausedAt: z.nullable(timestampSchema),
  pollTier: z.string(),
  pointsHardcore: z.number(),
  pointsSoftcore: z.number(),
  retroPoints: z.number(),
  rank: z.nullable(z.number()),
  totalRanked: z.nullable(z.number()),
  lastAchievementAt: z.nullable(timestampSchema),
});
export type IPlayerCard = z.infer<typeof playerCardSchema>;

export const achievementSchema = z.object({
  id: z.number(),
  accountId: z.number(),
  username: z.string(),
  achievementId: z.number(),
  title: z.string(),
  description: z.string(),
  points: z.number(),
  badgeName: z.nullable(z.string()),
  gameId: z.number(),
  gameTitle: z.string(),
  gameIcon: z.nullable(z.string()),
  hardcore: z.boolean(),
  earnedAt: timestampSchema,
});
export type IAchievement = z.infer<typeof achievementSchema>;

export const achievementListSchema = z.array(achievementSchema);

export const gameProgressSchema = z.object({
  accountId: z.number(),
  gameId: z.number(),
  gameTitle: z.string(),
  gameIcon: z.nullable(z.string()),
  earned: z.number(),
  total: z.number(),
  updatedAt: timestampSchema,
});
export type IGameProgress = z.infer<typeof gameProgressSchema>;

/** Collapsed library line on a player card; both modes folded together. */
export const standingSummarySchema = z.object({
  accountId: z.number(),
  mastered: z.number(),
  beaten: z.number(),
  inProgress: z.number(),
});
export type IStandingSummary = z.infer<typeof standingSummarySchema>;

export const snapshotSchema = z.object({
  players: z.array(playerCardSchema),
  recentAchievements: achievementListSchema,
  gameProgress: z.array(gameProgressSchema),
  standing: z.array(standingSummarySchema),
  latestEventId: z.number(),
  readMarker: z.number(),
  unreadCount: z.number(),
});
export type ISnapshot = z.infer<typeof snapshotSchema>;

export const consoleStandingSchema = z.object({
  consoleId: z.number(),
  consoleName: z.string(),
  iconUrl: z.nullable(z.string()),
  masteredHardcore: z.number(),
  beatenHardcore: z.number(),
  inProgressHardcore: z.number(),
  masteredSoftcore: z.number(),
  beatenSoftcore: z.number(),
  inProgressSoftcore: z.number(),
  games: z.number(),
});
export type IConsoleStanding = z.infer<typeof consoleStandingSchema>;

export const accountStandingSchema = z.object({
  rows: z.array(consoleStandingSchema),
  /** Null until the first library walk completes. */
  syncedAt: z.nullable(timestampSchema),
});
export type IAccountStanding = z.infer<typeof accountStandingSchema>;

export const catchUpSchema = z.object({
  achievements: achievementListSchema,
  unreadCount: z.number(),
  latestEventId: z.number(),
});
export type ICatchUp = z.infer<typeof catchUpSchema>;

/**
 * Without `upToEventId`, everything up to the latest event is acknowledged (the
 * catch-up screen's button); with it, the cursor stops at that event (an unlock
 * the user watched arrive live).
 */
export const acknowledgeBodySchema = z.object({
  upToEventId: z.optional(z.number().check(z.int(), z.positive())),
});
export type IAcknowledgeBody = z.infer<typeof acknowledgeBodySchema>;

export const acknowledgeSchema = z.object({
  unreadCount: z.number(),
});
export type IAcknowledge = z.infer<typeof acknowledgeSchema>;

// --- query parameters -------------------------------------------------------

/**
 * Query strings arrive as text, hence `coerce`. These stay server-side: the
 * front builds the same values from typed arguments and never parses them back.
 */
export const historyQuerySchema = z.object({
  limit: z.optional(z.coerce.number().check(z.int(), z.minimum(1), z.maximum(200))),
  beforeId: z.optional(z.coerce.number().check(z.int(), z.positive())),
  accountId: z.optional(z.coerce.number().check(z.int(), z.positive())),
});
