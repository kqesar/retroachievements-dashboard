const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export const POLL_TIERS = ['live', 'hot', 'warm', 'cool', 'idle', 'dormant', 'deep'] as const;
export type TPollTier = (typeof POLL_TIERS)[number];

/**
 * The dormancy ladder.
 *
 * The design hinges on one property of the RetroAchievements API:
 * `GetAchievementsEarnedBetween` accepts an arbitrary time range, so a single
 * call on wake-up recovers everything missed. Spacing polls out therefore loses
 * no achievement — it only costs notification latency, which is worthless when
 * nobody is watching. That is what makes hibernating this aggressively safe.
 *
 * Concretely, a six-month absence costs ~440 calls per account instead of the
 * ~87,600 a fixed 3-minute floor would spend.
 */
export const TIER_INTERVALS: Record<TPollTier, number> = {
  live: 15_000,
  hot: 20_000,
  warm: 2 * MINUTE,
  cool: 10 * MINUTE,
  idle: HOUR,
  dormant: 6 * HOUR,
  deep: DAY,
};

/** Upper bound on inactivity for each tier; `deep` catches everything beyond. */
const TIER_THRESHOLDS: ReadonlyArray<[TPollTier, number]> = [
  ['hot', 20 * MINUTE],
  ['warm', 3 * HOUR],
  ['cool', DAY],
  ['idle', 7 * DAY],
  ['dormant', 30 * DAY],
  ['deep', Number.POSITIVE_INFINITY],
];

export interface ITierInput {
  /** Last achievement seen for this account, or null if never. */
  lastAchievementAt: number | null;
  /** True while at least one dashboard is watching this account. */
  isWatched: boolean;
  now: number;
}

/**
 * Wake-on-visit is not an optimisation but the point: polling is intense
 * exactly while someone is playing and looking, and near-zero otherwise.
 */
export function selectTier({ lastAchievementAt, isWatched, now }: ITierInput): TPollTier {
  if (isWatched) return 'live';
  if (lastAchievementAt === null) return 'cool';

  const inactiveFor = Math.max(0, now - lastAchievementAt);
  for (const [tier, limit] of TIER_THRESHOLDS) {
    if (inactiveFor < limit) return tier;
  }
  return 'deep';
}

export function intervalFor(tier: TPollTier): number {
  return TIER_INTERVALS[tier];
}

/**
 * True once an account has been silent long enough to stop polling entirely.
 * A watched account is never auto-paused: opening the dashboard is an explicit
 * signal of interest.
 */
export function shouldAutoPause(input: ITierInput, autoPauseDays: number): boolean {
  if (input.isWatched || input.lastAchievementAt === null) return false;
  return input.now - input.lastAchievementAt >= autoPauseDays * DAY;
}

export function isDue(lastPolledAt: number | null, tier: TPollTier, now: number): boolean {
  if (lastPolledAt === null) return true;
  return now - lastPolledAt >= intervalFor(tier);
}

/**
 * Stats and game progress are skipped once an account is deeply dormant: only
 * the achievement window is worth a request when nothing has happened in weeks.
 */
export function shouldFetchSecondaryData(tier: TPollTier): boolean {
  return tier !== 'dormant' && tier !== 'deep';
}
