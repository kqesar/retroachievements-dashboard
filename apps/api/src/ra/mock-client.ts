import type { IRaAchievement, IRaClient, IRaGameProgress, IRaUserSummary } from './types.ts';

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
    const earned = this.unlockedSoFar().filter((a) => a.gameId === gameId).length;

    return {
      gameId: entry.gameId,
      gameTitle: entry.gameTitle,
      gameIcon: entry.gameIcon,
      earned,
      total: 42,
      lockedAchievements: [
        {
          achievementId: 900_001,
          title: 'The Long Haul',
          description: 'Finish the game without using a continue',
          points: 100,
          badgeName: '998877',
        },
      ],
    };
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
