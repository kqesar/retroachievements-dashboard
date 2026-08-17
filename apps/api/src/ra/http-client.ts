import { Agent, request as undiciRequest } from 'undici';
import { RaApiError } from './errors.ts';
import {
  mapAchievement,
  mapCompletionPage,
  mapConsoles,
  mapGameProgress,
  mapUserSummary,
} from './mappers.ts';
import type {
  IRaAchievement,
  IRaClient,
  IRaCompletionPage,
  IRaConsole,
  IRaGameProgress,
  IRaUserSummary,
} from './types.ts';

const BASE_URL = 'https://retroachievements.org/API';
const REQUEST_TIMEOUT_MS = 15_000;

/**
 * Keep-alive matters more than it looks on a 1 vCore VPS: without connection
 * reuse, every poll pays a fresh TLS handshake, which costs more CPU than the
 * request itself.
 */
const agent = new Agent({
  keepAliveTimeout: 60_000,
  keepAliveMaxTimeout: 300_000,
  connections: 4,
});

/** RetroAchievements asks integrations to identify themselves. */
const USER_AGENT = 'RA-Dashboard/0.1 (+https://github.com/kqesar/retroachievements-dashboard)';

/** Maps an HTTP status onto the error kinds the poller reacts to. */
function assertSuccessful(status: number, endpoint: string): void {
  if (status < 400) return;
  if (status === 401 || status === 403) {
    throw new RaApiError('unauthorized', 'RetroAchievements rejected the API key', status);
  }
  if (status === 429) {
    throw new RaApiError('rate_limited', 'RetroAchievements rate limit reached', status);
  }
  if (status === 404) throw new RaApiError('not_found', `${endpoint} returned 404`, status);
  throw new RaApiError('unexpected', `${endpoint} returned ${status}`, status);
}

export class HttpRaClient implements IRaClient {
  async verifyCredentials(username: string, apiKey: string): Promise<boolean> {
    try {
      const profile = await this.#get<{ User?: string; ID?: number }>('API_GetUserProfile.php', {
        u: username,
        y: apiKey,
      });
      // A valid key for a non-existent user still returns 200 with an empty
      // body, so presence of the echoed username is the real signal.
      return typeof profile.User === 'string' && profile.User.length > 0;
    } catch (error) {
      if (error instanceof RaApiError && error.kind === 'unauthorized') return false;
      throw error;
    }
  }

  async getUserSummary(username: string, apiKey: string): Promise<IRaUserSummary> {
    // Sequential on purpose. Firing both in parallel adds to the burst the
    // poller is already making during a backfill, and RetroAchievements then
    // throttles the second call — which showed up as a silently missing rank.
    const profile = await this.#get<Record<string, unknown>>('API_GetUserProfile.php', {
      u: username,
      y: apiKey,
    });

    let rank: Record<string, unknown> = {};
    try {
      rank = await this.#get<Record<string, unknown>>('API_GetUserRankAndScore.php', {
        u: username,
        y: apiKey,
      });
    } catch (error) {
      // Rank is cosmetic; losing it must not fail the whole summary. Rethrow
      // only a key rejection, which the poller has to act on.
      if (error instanceof RaApiError && error.invalidatesCredentials) throw error;
    }

    return mapUserSummary(username, profile, rank);
  }

  async getAchievementsEarnedBetween(
    username: string,
    apiKey: string,
    from: Date,
    to: Date,
  ): Promise<IRaAchievement[]> {
    // The endpoint takes epoch *seconds*; everything else in this codebase is
    // milliseconds, so the conversion is deliberate and local.
    const raw = await this.#get<unknown>('API_GetAchievementsEarnedBetween.php', {
      u: username,
      y: apiKey,
      f: String(Math.floor(from.getTime() / 1000)),
      t: String(Math.ceil(to.getTime() / 1000)),
    });

    if (!Array.isArray(raw)) return [];
    return raw.map(mapAchievement).filter((achievement) => achievement !== null);
  }

  async getGameProgress(
    username: string,
    apiKey: string,
    gameId: number,
  ): Promise<IRaGameProgress> {
    const raw = await this.#get<Record<string, unknown>>('API_GetGameInfoAndUserProgress.php', {
      u: username,
      y: apiKey,
      g: String(gameId),
    });

    return mapGameProgress(gameId, raw);
  }

  async getUserCompletionProgress(
    username: string,
    apiKey: string,
    offset: number,
    count: number,
  ): Promise<IRaCompletionPage> {
    const raw = await this.#get<unknown>('API_GetUserCompletionProgress.php', {
      u: username,
      y: apiKey,
      // 500 is the upstream ceiling; asking for more silently returns 500.
      c: String(Math.min(Math.max(count, 1), 500)),
      o: String(Math.max(offset, 0)),
    });

    return mapCompletionPage(raw);
  }

  async getConsoles(apiKey: string): Promise<IRaConsole[]> {
    // g=1 drops Hubs and Events, which are not consoles and would pollute a
    // per-console tally; a=1 drops systems RetroAchievements has retired.
    const raw = await this.#get<unknown>('API_GetConsoleIDs.php', { y: apiKey, g: '1', a: '1' });
    return mapConsoles(raw);
  }

  async #get<T>(endpoint: string, params: Record<string, string>): Promise<T> {
    const url = new URL(`${BASE_URL}/${endpoint}`);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);

    let response: Awaited<ReturnType<typeof undiciRequest>>;
    try {
      response = await undiciRequest(url, {
        method: 'GET',
        dispatcher: agent,
        headersTimeout: REQUEST_TIMEOUT_MS,
        bodyTimeout: REQUEST_TIMEOUT_MS,
        headers: { 'user-agent': USER_AGENT, accept: 'application/json' },
      });
    } catch (cause) {
      throw new RaApiError('network', `Request to ${endpoint} failed: ${(cause as Error).message}`);
    }

    const status = response.statusCode;
    const text = await response.body.text();

    assertSuccessful(status, endpoint);

    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new RaApiError('unexpected', `${endpoint} returned non-JSON content`, status);
    }

    // The API answers some auth failures with 200 and an error payload.
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const error = (parsed as { Error?: unknown }).Error;
      if (typeof error === 'string' && error.length > 0) {
        const unauthorized = /invalid|unauthor|api key|credential/i.test(error);
        throw new RaApiError(unauthorized ? 'unauthorized' : 'unexpected', error, status);
      }
    }

    return parsed as T;
  }
}
