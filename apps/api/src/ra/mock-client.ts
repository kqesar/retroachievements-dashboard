import type {
  IRaAchievement,
  IRaClient,
  IRaCompletionPage,
  IRaConsole,
  IRaGameProgress,
  IRaUserSummary,
} from './types.ts';

/**
 * Fixture-backed RA client used when RA_MOCK=true.
 *
 * It drip-feeds achievements on a timer so that toasts, the live ticker and the
 * catch-up screen can all be exercised without a single network call — the dev
 * loop restarts on every file save, and burning RetroAchievements quota on that
 * would be exactly the waste we designed the dormancy ladder to avoid.
 */

const CATALOGUE = [
  {
    title: 'Frog Power',
    description: 'Restore Frog to his former glory',
    points: 10,
    badgeName: '112233',
    gameId: 319,
    gameTitle: 'Chrono Trigger',
    gameIcon: '/Images/056340.png',
  },
  {
    title: 'Varia Suit',
    description: 'Acquire the Varia Suit',
    points: 25,
    badgeName: '223344',
    gameId: 10003,
    gameTitle: 'Super Metroid',
    gameIcon: '/Images/061234.png',
  },
  {
    title: 'Master Sword',
    description: 'Pull the Master Sword from its pedestal',
    points: 50,
    badgeName: '334455',
    gameId: 1448,
    gameTitle: 'The Legend of Zelda: A Link to the Past',
    gameIcon: '/Images/052549.png',
  },
  {
    title: 'Mode 7 Mastery',
    description: 'Win a race without hitting a wall',
    points: 5,
    badgeName: '445566',
    gameId: 228,
    gameTitle: 'Super Mario Kart',
    gameIcon: '/Images/048119.png',
  },
] as const;

/**
 * A game's achievement catalogue, shared by every fixture game.
 *
 * Deliberately covers all four `type` values the live API returns — including
 * the unclassified `null` that makes up roughly half of a real set — so the
 * per-game screen's filters can be exercised end to end with RA_MOCK=true.
 * Ids 100000-100003 line up with `unlockedSoFar`, so whichever game is asked
 * for, exactly one entry shows as unlocked.
 */
const MOCK_GAME_ACHIEVEMENTS = [
  {
    achievementId: 100_000,
    title: 'Frog Power',
    description: 'Restore Frog to his former glory',
    points: 10,
    trueRatio: 12,
    badgeName: '112233',
    type: 'progression' as const,
    numAwarded: 39_476,
    numAwardedHardcore: 21_003,
  },
  {
    achievementId: 100_001,
    title: 'Varia Suit',
    description: 'Acquire the Varia Suit',
    points: 25,
    trueRatio: 31,
    badgeName: '223344',
    type: 'missable' as const,
    numAwarded: 14_607,
    numAwardedHardcore: 8_120,
  },
  {
    achievementId: 100_002,
    title: 'Master Sword',
    description: 'Pull the Master Sword from its pedestal',
    points: 50,
    trueRatio: 74,
    badgeName: '334455',
    type: 'win_condition' as const,
    numAwarded: 6_240,
    numAwardedHardcore: 3_115,
  },
  {
    achievementId: 100_003,
    title: 'Mode 7 Mastery',
    description: 'Win a race without hitting a wall',
    points: 5,
    trueRatio: 5,
    badgeName: '445566',
    type: null,
    numAwarded: 28_900,
    numAwardedHardcore: 15_400,
  },
  {
    achievementId: 900_001,
    title: 'The Long Haul',
    description: 'Finish the game without using a continue',
    points: 100,
    trueRatio: 240,
    badgeName: '998877',
    type: 'missable' as const,
    numAwarded: 812,
    numAwardedHardcore: 402,
  },
  {
    achievementId: 900_002,
    title: 'No Stone Unturned',
    description: 'Open every chest in the game',
    points: 25,
    trueRatio: 40,
    badgeName: '887766',
    type: null,
    numAwarded: 3_401,
    numAwardedHardcore: 1_760,
  },
  {
    achievementId: 900_003,
    title: 'Point of No Return',
    description: 'Reach the final area',
    points: 50,
    trueRatio: 61,
    badgeName: '776655',
    type: 'progression' as const,
    numAwarded: 9_233,
    numAwardedHardcore: 4_990,
  },
];

/**
 * An unlock from long before the account was ever tracked.
 *
 * Modelled on a real report: an achievement earned a year earlier showed as
 * locked because `achievements` is only ever filled by walking time windows,
 * and no window can reach back that far. The per-game response is the only
 * place this unlock exists, so the fixture must contain one — otherwise
 * RA_MOCK=true cannot exercise the path that recovers it.
 */
const HISTORIC_UNLOCK = {
  achievementId: 943,
  title: 'Illuminating',
  description: 'Obtain the Lamp from the cell block',
  points: 2,
  trueRatio: 2,
  badgeName: '001234',
  type: 'missable' as const,
  numAwarded: 39_476,
  numAwardedHardcore: 21_003,
  earnedAt: new Date('2025-08-15T15:49:10Z'),
};

const MOCK_CONSOLES = [
  {
    consoleId: 3,
    name: 'SNES/Super Famicom',
    iconUrl: 'https://static.retroachievements.org/assets/images/system/snes.png',
    isGameSystem: true,
    active: true,
  },
  {
    consoleId: 1,
    name: 'Genesis/Mega Drive',
    iconUrl: 'https://static.retroachievements.org/assets/images/system/md.png',
    isGameSystem: true,
    active: true,
  },
  {
    consoleId: 4,
    name: 'Game Boy',
    iconUrl: 'https://static.retroachievements.org/assets/images/system/gb.png',
    isGameSystem: true,
    active: true,
  },
];

/**
 * A library covering every award kind, plus games still in progress in each
 * mode. Without all five states the per-console tally cannot be checked.
 */
const MOCK_COMPLETION = [
  {
    gameId: 319,
    title: 'Chrono Trigger',
    icon: '/Images/056340.png',
    consoleId: 3,
    consoleName: 'SNES/Super Famicom',
    maxPossible: 60,
    numAwarded: 60,
    numAwardedHardcore: 60,
    highestAwardKind: 'mastered' as const,
  },
  {
    gameId: 1448,
    title: 'The Legend of Zelda: A Link to the Past',
    icon: '/Images/052549.png',
    consoleId: 3,
    consoleName: 'SNES/Super Famicom',
    maxPossible: 109,
    numAwarded: 109,
    numAwardedHardcore: 40,
    highestAwardKind: 'completed' as const,
  },
  {
    gameId: 228,
    title: 'Super Mario Kart',
    icon: '/Images/048119.png',
    consoleId: 3,
    consoleName: 'SNES/Super Famicom',
    maxPossible: 40,
    numAwarded: 30,
    numAwardedHardcore: 30,
    highestAwardKind: 'beaten-hardcore' as const,
  },
  {
    gameId: 10003,
    title: 'Super Metroid',
    icon: '/Images/061234.png',
    consoleId: 3,
    consoleName: 'SNES/Super Famicom',
    maxPossible: 70,
    numAwarded: 35,
    numAwardedHardcore: 0,
    highestAwardKind: 'beaten-softcore' as const,
  },
  {
    gameId: 501,
    title: 'Sonic the Hedgehog',
    icon: '/Images/050001.png',
    consoleId: 1,
    consoleName: 'Genesis/Mega Drive',
    maxPossible: 50,
    numAwarded: 12,
    numAwardedHardcore: 12,
    highestAwardKind: null,
  },
  {
    gameId: 502,
    title: 'Streets of Rage 2',
    icon: '/Images/050002.png',
    consoleId: 1,
    consoleName: 'Genesis/Mega Drive',
    maxPossible: 44,
    numAwarded: 8,
    numAwardedHardcore: 0,
    highestAwardKind: null,
  },
  {
    gameId: 701,
    title: "Link's Awakening",
    icon: '/Images/050003.png',
    consoleId: 4,
    consoleName: 'Game Boy',
    maxPossible: 55,
    numAwarded: 55,
    numAwardedHardcore: 55,
    highestAwardKind: 'mastered' as const,
  },
];

/** New fixture achievement every 45s, so a dev session sees several unlocks. */
const UNLOCK_INTERVAL_MS = 45_000;

export class MockRaClient implements IRaClient {
  private readonly startedAt = Date.now();

  async verifyCredentials(username: string, apiKey: string): Promise<boolean> {
    // Lets the onboarding screen exercise both branches without network access.
    return username.length > 0 && apiKey.length >= 8 && !apiKey.startsWith('invalid');
  }

  async getUserSummary(username: string): Promise<IRaUserSummary> {
    const unlocked = this.unlockedSoFar();
    const points = unlocked.reduce((sum, achievement) => sum + achievement.points, 0);

    return {
      username,
      displayName: username,
      avatarUrl: `/UserPic/${username}.png`,
      pointsHardcore: 12_480 + points,
      pointsSoftcore: 340,
      retroPoints: 31_205 + points * 3,
      rank: 1842,
      totalRanked: 74_310,
    };
  }

  async getAchievementsEarnedBetween(
    _username: string,
    _apiKey: string,
    from: Date,
    to: Date,
  ): Promise<IRaAchievement[]> {
    return this.unlockedSoFar().filter(
      (achievement) => achievement.earnedAt > from && achievement.earnedAt <= to,
    );
  }

  async getGameProgress(
    _username: string,
    _apiKey: string,
    gameId: number,
  ): Promise<IRaGameProgress> {
    const entry = CATALOGUE.find((candidate) => candidate.gameId === gameId) ?? CATALOGUE[0];
    const unlocked = new Map(
      this.unlockedSoFar()
        .filter((achievement) => achievement.gameId === entry.gameId)
        .map((achievement) => [achievement.achievementId, achievement.earnedAt]),
    );

    // Every `type` the live API produces, including the unclassified null
    // majority, so the screen's filters can be exercised without network access.
    const achievements = MOCK_GAME_ACHIEVEMENTS.map((template, index) => {
      const earnedAt = unlocked.get(template.achievementId) ?? null;
      return {
        ...template,
        displayOrder: index + 1,
        earnedAt,
        // The mock plays in hardcore, matching `unlockedSoFar`.
        earnedHardcoreAt: earnedAt,
      };
    });

    // Always unlocked, and never emitted by `getAchievementsEarnedBetween`:
    // this is the achievement only the per-game response knows about.
    achievements.push({
      ...HISTORIC_UNLOCK,
      displayOrder: achievements.length + 1,
      earnedAt: HISTORIC_UNLOCK.earnedAt,
      earnedHardcoreAt: HISTORIC_UNLOCK.earnedAt,
    });

    return {
      gameId: entry.gameId,
      gameTitle: entry.gameTitle,
      gameIcon: entry.gameIcon,
      consoleId: 3,
      consoleName: 'SNES/Super Famicom',
      earned: achievements.filter((achievement) => achievement.earnedAt !== null).length,
      total: achievements.length,
      numDistinctPlayersCasual: 46_353,
      numDistinctPlayersHardcore: 46_353,
      achievements,
      lockedAchievements: achievements
        .filter((achievement) => achievement.earnedAt === null)
        .map(({ achievementId, title, description, points, badgeName }) => ({
          achievementId,
          title,
          description,
          points,
          badgeName,
        })),
    };
  }

  async getUserCompletionProgress(
    _username: string,
    _apiKey: string,
    offset: number,
    count: number,
  ): Promise<IRaCompletionPage> {
    // Paginated for real so the walk logic — and its page ceiling — is exercised
    // rather than short-circuited by a single-page fixture.
    return {
      total: MOCK_COMPLETION.length,
      entries: MOCK_COMPLETION.slice(offset, offset + count).map((entry) => ({
        ...entry,
        highestAwardDate: entry.highestAwardKind ? new Date('2026-08-01T12:00:00Z') : null,
        mostRecentAwardDate: new Date('2026-08-10T12:00:00Z'),
      })),
    };
  }

  async getConsoles(_apiKey: string): Promise<IRaConsole[]> {
    return MOCK_CONSOLES.map((console) => ({ ...console }));
  }

  /** Deterministic from process start: N achievements revealed after N intervals. */
  private unlockedSoFar(): IRaAchievement[] {
    const elapsed = Date.now() - this.startedAt;
    const count = Math.min(CATALOGUE.length, Math.floor(elapsed / UNLOCK_INTERVAL_MS) + 1);

    return CATALOGUE.slice(0, count).map((entry, index) => ({
      achievementId: 100_000 + index,
      title: entry.title,
      description: entry.description,
      points: entry.points,
      badgeName: entry.badgeName,
      gameId: entry.gameId,
      gameTitle: entry.gameTitle,
      gameIcon: entry.gameIcon,
      hardcore: true,
      earnedAt: new Date(this.startedAt + index * UNLOCK_INTERVAL_MS),
    }));
  }
}
