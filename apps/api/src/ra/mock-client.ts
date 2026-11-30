import type {
  IRaAchievement,
  IRaClient,
  IRaCompletionEntry,
  IRaCompletionPage,
  IRaConsole,
  IRaGameProgress,
  IRaUserSummary,
  TRaAwardKind,
} from './types.ts';

/**
 * Fixture-backed RA client used when RA_MOCK=true.
 *
 * It drip-feeds achievements on a timer so that toasts, the live ticker and the
 * catch-up screen can all be exercised without a single network call — the dev
 * loop restarts on every file save, and burning RetroAchievements quota on that
 * would be exactly the waste we designed the dormancy ladder to avoid.
 *
 * Everything per-player (points, rank, which game is current, library tallies)
 * is derived deterministically from the username, so a dashboard following
 * several mock players looks like several players rather than one repeated.
 *
 * Image paths all point at files that exist on media.retroachievements.org
 * (checked with curl, not assumed): a fixture URL that 404s shows up as a
 * broken image in the UI, which is exactly the kind of thing mock mode should
 * never be the cause of.
 */

/** Games the fixtures know about. Icons are the real RA box art for each title. */
const GAMES = [
  { gameId: 319, title: 'Chrono Trigger', icon: '/Images/000054.png', consoleId: 3, max: 60 },
  {
    gameId: 1448,
    title: 'The Legend of Zelda: A Link to the Past',
    icon: '/Images/000085.png',
    consoleId: 3,
    max: 109,
  },
  { gameId: 228, title: 'Top Gear 3000', icon: '/Images/000242.png', consoleId: 3, max: 40 },
  { gameId: 10003, title: 'Super Mario World', icon: '/Images/000023.png', consoleId: 3, max: 96 },
  { gameId: 501, title: 'Sonic the Hedgehog', icon: '/Images/000011.png', consoleId: 1, max: 50 },
  {
    gameId: 502,
    title: 'Sonic the Hedgehog 2',
    icon: '/Images/000358.png',
    consoleId: 1,
    max: 44,
  },
  { gameId: 701, title: "Link's Awakening", icon: '/Images/000064.png', consoleId: 4, max: 55 },
] as const;

const CATALOGUE = [
  {
    title: 'Frog Power',
    description: 'Restore Frog to his former glory',
    points: 10,
    badgeName: '123456',
    gameId: 319,
  },
  {
    title: 'Yoshi Rider',
    description: 'Hatch a Yoshi and ride it to the end of a level',
    points: 25,
    badgeName: '456789',
    gameId: 10003,
  },
  {
    title: 'Master Sword',
    description: 'Pull the Master Sword from its pedestal',
    points: 50,
    badgeName: '100000',
    gameId: 1448,
  },
  {
    title: 'Clean Lap',
    description: 'Win a race without hitting a wall',
    points: 5,
    badgeName: '667788',
    gameId: 228,
  },
] as const;

/**
 * Badge art reused as avatars. RA serves one default picture for every
 * username it does not know, so `/UserPic/<name>.png` would make all mock
 * players look identical; these resolve and differ.
 */
const AVATAR_BADGES = [
  '200000',
  '300000',
  '400000',
  '556677',
  '567890',
  '678901',
  '234567',
  '445566',
] as const;

/**
 * A game's achievement catalogue, shared by every fixture game.
 *
 * Deliberately covers all four `type` values the live API returns — including
 * the unclassified `null` that makes up roughly half of a real set — so the
 * per-game screen's filters can be exercised end to end with RA_MOCK=true.
 * Ids 100000-100003 line up with `unlockedSoFar`, so whichever game is asked
 * for, exactly one of those shows as unlocked (plus, per player, a few of the
 * 9000xx ones — see `earlierUnlocks`).
 */
const MOCK_GAME_ACHIEVEMENTS = [
  {
    achievementId: 100_000,
    title: 'Frog Power',
    description: 'Restore Frog to his former glory',
    points: 10,
    trueRatio: 12,
    badgeName: '123456',
    type: 'progression' as const,
    numAwarded: 39_476,
    numAwardedHardcore: 21_003,
  },
  {
    achievementId: 100_001,
    title: 'Yoshi Rider',
    description: 'Hatch a Yoshi and ride it to the end of a level',
    points: 25,
    trueRatio: 31,
    badgeName: '456789',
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
    badgeName: '100000',
    type: 'win_condition' as const,
    numAwarded: 6_240,
    numAwardedHardcore: 3_115,
  },
  {
    achievementId: 100_003,
    title: 'Clean Lap',
    description: 'Win a race without hitting a wall',
    points: 5,
    trueRatio: 5,
    badgeName: '667788',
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
    badgeName: '678901',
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
    badgeName: '567890',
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
    badgeName: '345678',
    type: 'progression' as const,
    numAwarded: 9_233,
    numAwardedHardcore: 4_990,
  },
  {
    achievementId: 900_004,
    title: 'Pocket Change',
    description: 'Collect 1,000 coins in a single save',
    points: 10,
    trueRatio: 14,
    badgeName: '300000',
    type: null,
    numAwarded: 17_520,
    numAwardedHardcore: 9_870,
  },
  {
    achievementId: 900_005,
    title: 'Final Showdown',
    description: 'Defeat the last boss',
    points: 25,
    trueRatio: 33,
    badgeName: '200000',
    type: 'win_condition' as const,
    numAwarded: 11_064,
    numAwardedHardcore: 6_212,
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
  badgeName: '223344',
  type: 'missable' as const,
  numAwarded: 39_476,
  numAwardedHardcore: 21_003,
  earnedAt: new Date('2025-08-15T15:49:10Z'),
};

/** Ids of the 9000xx achievements a given player may already hold. 900001 never is. */
const OPTIONAL_EARLIER_UNLOCKS = [900_002, 900_003, 900_004, 900_005] as const;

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

/** The standings a library entry can be in; every award kind plus both in-progress modes. */
const LIBRARY_STATES = [
  'mastered',
  'completed',
  'beaten-hardcore',
  'beaten-softcore',
  'progress-hardcore',
  'progress-softcore',
] as const;

/** New fixture achievement every 45s, so a dev session sees several unlocks. */
const UNLOCK_INTERVAL_MS = 45_000;

/** Spread of the per-player phase, so two players never unlock in the same instant. */
const UNLOCK_PHASE_MS = 20_000;

const TOTAL_RANKED = 74_310;

const ONE_DAY_MS = 86_400_000;

/** FNV-1a: tiny, stable across runs and platforms, and plenty for picking fixtures. */
function hash(text: string): number {
  let value = 0x81_1c_9d_c5;
  for (let index = 0; index < text.length; index += 1) {
    value ^= text.charCodeAt(index);
    value = Math.imul(value, 0x01_00_01_93);
  }
  return value >>> 0;
}

/** A stable integer in [0, modulo) for this player and this purpose. */
function pick(username: string, salt: string, modulo: number): number {
  return hash(`${username.toLowerCase()}:${salt}`) % modulo;
}

function gameById(gameId: number) {
  return GAMES.find((game) => game.gameId === gameId) ?? GAMES[0];
}

function consoleName(consoleId: number): string {
  return MOCK_CONSOLES.find((entry) => entry.consoleId === consoleId)?.name ?? 'Unknown';
}

export class MockRaClient implements IRaClient {
  private readonly startedAt = Date.now();

  async verifyCredentials(username: string, apiKey: string): Promise<boolean> {
    // Lets the onboarding screen exercise both branches without network access.
    return username.length > 0 && apiKey.length >= 8 && !apiKey.startsWith('invalid');
  }

  async getUserSummary(username: string): Promise<IRaUserSummary> {
    const points = this.unlockedSoFar(username).reduce(
      (sum, achievement) => sum + achievement.points,
      0,
    );
    const hardcore = 2_000 + pick(username, 'hardcore', 40_000) + points;

    return {
      username,
      displayName: username,
      avatarUrl: `/Badge/${AVATAR_BADGES[pick(username, 'avatar', AVATAR_BADGES.length)]}.png`,
      pointsHardcore: hardcore,
      pointsSoftcore: 100 + pick(username, 'softcore', 1_500),
      retroPoints: Math.round(hardcore * 2.4) + pick(username, 'retro', 2_000),
      rank: 150 + pick(username, 'rank', 60_000),
      totalRanked: TOTAL_RANKED,
    };
  }

  async getAchievementsEarnedBetween(
    username: string,
    _apiKey: string,
    from: Date,
    to: Date,
  ): Promise<IRaAchievement[]> {
    return this.unlockedSoFar(username).filter(
      (achievement) => achievement.earnedAt > from && achievement.earnedAt <= to,
    );
  }

  async getGameProgress(
    username: string,
    _apiKey: string,
    gameId: number,
  ): Promise<IRaGameProgress> {
    const game = gameById(gameId);
    const unlocked = new Map(
      this.unlockedSoFar(username)
        .filter((achievement) => achievement.gameId === game.gameId)
        .map((achievement) => [achievement.achievementId, achievement.earnedAt]),
    );
    const earlier = this.earlierUnlocks(username);

    // Every `type` the live API produces, including the unclassified null
    // majority, so the screen's filters can be exercised without network access.
    const achievements = MOCK_GAME_ACHIEVEMENTS.map((template, index) => {
      const earnedAt = unlocked.get(template.achievementId) ?? earlier.get(template.achievementId);
      return {
        ...template,
        displayOrder: index + 1,
        earnedAt: earnedAt ?? null,
        // The mock plays in hardcore, matching `unlockedSoFar`.
        earnedHardcoreAt: earnedAt ?? null,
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
      gameId: game.gameId,
      gameTitle: game.title,
      gameIcon: game.icon,
      consoleId: game.consoleId,
      consoleName: consoleName(game.consoleId),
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
    username: string,
    _apiKey: string,
    offset: number,
    count: number,
  ): Promise<IRaCompletionPage> {
    const library = this.library(username);

    // Paginated for real so the walk logic — and its page ceiling — is exercised
    // rather than short-circuited by a single-page fixture.
    return {
      total: library.length,
      entries: library.slice(offset, offset + count),
    };
  }

  async getConsoles(_apiKey: string): Promise<IRaConsole[]> {
    return MOCK_CONSOLES.map((console) => ({ ...console }));
  }

  /**
   * Deterministic from process start: N achievements revealed after N intervals.
   *
   * Each player walks the same four-entry catalogue from a different starting
   * point and on a different phase, so their current game and the moment of
   * their next unlock both differ. The first unlock is always already there, so
   * a fresh dashboard is never empty.
   */
  private unlockedSoFar(username: string): IRaAchievement[] {
    const now = Date.now();
    const rotation = pick(username, 'rotation', CATALOGUE.length);
    const phase = pick(username, 'phase', UNLOCK_PHASE_MS);

    return CATALOGUE.map((_entry, step) => ({
      // Rotating the list keeps every entry's id (its position in CATALOGUE).
      index: (rotation + step) % CATALOGUE.length,
      earnedAt: this.unlockTime(step, phase),
    }))
      .filter(({ earnedAt }) => earnedAt.getTime() <= now)
      .map(({ index, earnedAt }) => {
        const entry = CATALOGUE[index] ?? CATALOGUE[0];
        const game = gameById(entry.gameId);
        return {
          achievementId: 100_000 + index,
          title: entry.title,
          description: entry.description,
          points: entry.points,
          badgeName: entry.badgeName,
          gameId: game.gameId,
          gameTitle: game.title,
          gameIcon: game.icon,
          hardcore: true,
          earnedAt,
        };
      });
  }

  private unlockTime(step: number, phase: number): Date {
    return new Date(this.startedAt + (step === 0 ? 0 : step * UNLOCK_INTERVAL_MS + phase));
  }

  /** Per-player subset of the 9000xx achievements, earned before this process started. */
  private earlierUnlocks(username: string): Map<number, Date> {
    const earned = new Map<number, Date>();
    OPTIONAL_EARLIER_UNLOCKS.forEach((achievementId, index) => {
      if (pick(username, `earlier:${achievementId}`, 2) === 1) {
        earned.set(achievementId, new Date(this.startedAt - (index + 1) * ONE_DAY_MS));
      }
    });
    return earned;
  }

  /**
   * A player's library: most of the fixture games, each in a standing that
   * depends on the player, so the per-console tallies differ from one to the next.
   */
  private library(username: string): IRaCompletionEntry[] {
    const kept = GAMES.filter(
      (game, index) => index === 0 || pick(username, `owns:${game.gameId}`, 4) !== 0,
    );

    return kept.map((game) => {
      const state =
        LIBRARY_STATES[pick(username, `state:${game.gameId}`, LIBRARY_STATES.length)] ?? 'mastered';
      const fraction = 0.1 + pick(username, `fraction:${game.gameId}`, 40) / 100;
      const { numAwarded, numAwardedHardcore, kind } = standing(state, game.max, fraction);

      return {
        gameId: game.gameId,
        title: game.title,
        icon: game.icon,
        consoleId: game.consoleId,
        consoleName: consoleName(game.consoleId),
        maxPossible: game.max,
        numAwarded,
        numAwardedHardcore,
        highestAwardKind: kind,
        highestAwardDate: kind ? new Date('2026-08-01T12:00:00Z') : null,
        mostRecentAwardDate: new Date('2026-08-10T12:00:00Z'),
      };
    });
  }
}

function standing(
  state: (typeof LIBRARY_STATES)[number],
  max: number,
  fraction: number,
): { numAwarded: number; numAwardedHardcore: number; kind: TRaAwardKind } {
  const partial = Math.max(1, Math.round(max * fraction));

  switch (state) {
    case 'mastered':
      return { numAwarded: max, numAwardedHardcore: max, kind: 'mastered' };
    case 'completed':
      return { numAwarded: max, numAwardedHardcore: Math.round(max * 0.4), kind: 'completed' };
    case 'beaten-hardcore': {
      const beaten = Math.round(max * 0.75);
      return { numAwarded: beaten, numAwardedHardcore: beaten, kind: 'beaten-hardcore' };
    }
    case 'beaten-softcore':
      return { numAwarded: Math.round(max * 0.6), numAwardedHardcore: 0, kind: 'beaten-softcore' };
    case 'progress-hardcore':
      return { numAwarded: partial, numAwardedHardcore: partial, kind: null };
    case 'progress-softcore':
      return { numAwarded: partial, numAwardedHardcore: 0, kind: null };
  }
}
