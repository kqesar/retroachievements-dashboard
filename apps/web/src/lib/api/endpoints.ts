import {
  accountStandingSchema,
  achievementListSchema,
  acknowledgeSchema,
  activeSessionListSchema,
  addSubscriptionResultSchema,
  catchUpSchema,
  credentialsStatusSchema,
  gameDetailSchema,
  healthSchema,
  type IAcknowledgeBody,
  sessionUserSchema,
  snapshotSchema,
  subscriptionListSchema,
} from '@ra-dashboard/contracts';
import { request } from './client.ts';

/*
 * Payload shapes are no longer declared here. They live in
 * `@ra-dashboard/contracts`, where the API derives its handler return types
 * from the very same schemas — so a response and this file cannot drift apart
 * without the build failing.
 *
 * Re-exported below so components keep importing their types from here.
 */
export type {
  IAccountStanding,
  IAchievement,
  IActiveSession,
  IConsoleStanding,
  ICredentialsStatus,
  IGameAchievement,
  IGameDetail,
  IGameProgress,
  IGameSummary,
  IPlayerCard,
  ISessionUser,
  ISnapshot,
  IStandingSummary,
  ISubscription,
  TAchievementType,
} from '@ra-dashboard/contracts';

export const authApi = {
  login: (login: string, password: string) =>
    request('/auth/login', {
      method: 'POST',
      body: { login, password },
      schema: sessionUserSchema,
    }),

  logout: () => request<null>('/auth/logout', { method: 'POST' }),

  me: () => request('/auth/me', { schema: sessionUserSchema }),

  changePassword: (currentPassword: string, newPassword: string) =>
    request<null>('/auth/change-password', {
      method: 'POST',
      body: { currentPassword, newPassword },
    }),

  sessions: () => request('/auth/sessions', { schema: activeSessionListSchema }),

  revokeOtherSessions: () => request<null>('/auth/sessions', { method: 'DELETE' }),
};

export const credentialsApi = {
  get: () => request('/credentials', { schema: credentialsStatusSchema }),

  set: (raUsername: string, apiKey: string) =>
    request('/credentials', {
      method: 'PUT',
      body: { raUsername, apiKey },
      schema: credentialsStatusSchema,
    }),

  revoke: () => request<null>('/credentials', { method: 'DELETE' }),
};

export const dashboardApi = {
  snapshot: () => request('/dashboard/snapshot', { schema: snapshotSchema }),

  history: (params: { limit?: number; beforeId?: number; accountId?: number } = {}) => {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined) query.set(key, String(value));
    }
    const suffix = query.size > 0 ? `?${query}` : '';
    return request(`/dashboard/history${suffix}`, { schema: achievementListSchema });
  },

  catchUp: () => request('/dashboard/catch-up', { schema: catchUpSchema }),

  acknowledge: (upToEventId?: number) =>
    request('/dashboard/catch-up/ack', {
      method: 'POST',
      body: { upToEventId } satisfies IAcknowledgeBody,
      schema: acknowledgeSchema,
    }),

  completion: (accountId: number) =>
    request(`/dashboard/completion?accountId=${accountId}`, { schema: accountStandingSchema }),
};

export const gamesApi = {
  detail: (gameId: number, accountId: number) =>
    request(`/games/${gameId}?accountId=${accountId}`, { schema: gameDetailSchema }),
};

export const subscriptionsApi = {
  list: () => request('/subscriptions', { schema: subscriptionListSchema }),

  add: (raUsername: string) =>
    request('/subscriptions', {
      method: 'POST',
      body: { raUsername },
      schema: addSubscriptionResultSchema,
    }),

  remove: (accountId: number) => request<null>(`/subscriptions/${accountId}`, { method: 'DELETE' }),
};

export const healthApi = {
  check: () => request('/health', { schema: healthSchema }),
};
