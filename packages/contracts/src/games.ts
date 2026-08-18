import { z } from 'zod/mini';
import { timestampSchema } from './common.ts';

/** RetroAchievements' own classification; null for the unclassified majority. */
export const achievementTypeSchema = z.nullable(
  z.enum(['progression', 'win_condition', 'missable']),
);
export type TAchievementType = z.infer<typeof achievementTypeSchema>;

export const gameSummarySchema = z.object({
  gameId: z.number(),
  title: z.string(),
  icon: z.nullable(z.string()),
  consoleId: z.nullable(z.number()),
  consoleName: z.nullable(z.string()),
  numAchievements: z.number(),
  numDistinctPlayersCasual: z.number(),
  numDistinctPlayersHardcore: z.number(),
  updatedAt: timestampSchema,
});
export type IGameSummary = z.infer<typeof gameSummarySchema>;

export const gameAchievementSchema = z.object({
  achievementId: z.number(),
  title: z.string(),
  description: z.string(),
  points: z.number(),
  trueRatio: z.number(),
  badgeName: z.nullable(z.string()),
  type: achievementTypeSchema,
  /** RetroAchievements' own order. The screen freezes it; see GameDetail. */
  displayOrder: z.number(),
  numAwarded: z.number(),
  numAwardedHardcore: z.number(),
  earnedAt: z.nullable(timestampSchema),
  earnedHardcoreAt: z.nullable(timestampSchema),
});
export type IGameAchievement = z.infer<typeof gameAchievementSchema>;

export const gameDetailSchema = z.object({
  game: gameSummarySchema,
  player: z.object({
    accountId: z.number(),
    username: z.string(),
    displayName: z.nullable(z.string()),
    avatarUrl: z.nullable(z.string()),
  }),
  achievements: z.array(gameAchievementSchema),
  /** True when RetroAchievements could not be reached and this is cached data. */
  stale: z.boolean(),
});
export type IGameDetail = z.infer<typeof gameDetailSchema>;
