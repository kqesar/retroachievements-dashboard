import { request } from './client.ts';

export interface ISessionUser {
  id: number;
  login: string;
  role: 'admin' | 'user';
  mustChangePassword: boolean;
  raKeyStatus: 'missing' | 'valid' | 'invalid';
}

export interface IActiveSession {
  createdAt: number;
  lastSeenAt: number;
  expiresAt: number;
  ip: string | null;
  userAgent: string | null;
  current: boolean;
}

export const authApi = {
  login: (login: string, password: string) =>
    request<ISessionUser>('/auth/login', { method: 'POST', body: { login, password } }),

  logout: () => request<null>('/auth/logout', { method: 'POST' }),

  me: () => request<ISessionUser>('/auth/me'),

  changePassword: (currentPassword: string, newPassword: string) =>
    request<null>('/auth/change-password', {
      method: 'POST',
      body: { currentPassword, newPassword },
    }),

  sessions: () => request<IActiveSession[]>('/auth/sessions'),

  revokeOtherSessions: () => request<null>('/auth/sessions', { method: 'DELETE' }),
};

export interface ICredentialsStatus {
  raUsername: string | null;
  maskedKey: string | null;
  status: 'missing' | 'valid' | 'invalid';
  checkedAt: number | null;
}

export const credentialsApi = {
  get: () => request<ICredentialsStatus>('/credentials'),

  set: (raUsername: string, apiKey: string) =>
    request<ICredentialsStatus>('/credentials', { method: 'PUT', body: { raUsername, apiKey } }),

  revoke: () => request<null>('/credentials', { method: 'DELETE' }),
};

export interface IPlayerCard {
  accountId: number;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  isPrimary: boolean;
  pausedAt: number | null;
  pollTier: string;
  pointsHardcore: number;
  pointsSoftcore: number;
  retroPoints: number;
  rank: number | null;
  totalRanked: number | null;
  lastAchievementAt: number | null;
}

export interface IAchievement {
  id: number;
  accountId: number;
  username: string;
  achievementId: number;
  title: string;
  description: string;
  points: number;
  badgeName: string | null;
  gameId: number;
  gameTitle: string;
  gameIcon: string | null;
  hardcore: boolean;
  earnedAt: number;
}

export interface IGameProgress {
  accountId: number;
  gameId: number;
  gameTitle: string;
  gameIcon: string | null;
  earned: number;
  total: number;
  updatedAt: number;
}

/** Collapsed library line on a player card; both modes folded together. */
export interface IStandingSummary {
  accountId: number;
  mastered: number;
  beaten: number;
  inProgress: number;
}

export interface ISnapshot {
  players: IPlayerCard[];
  recentAchievements: IAchievement[];
  gameProgress: IGameProgress[];
  standing: IStandingSummary[];
  latestEventId: number;
  readMarker: number;
  unreadCount: number;
}

export interface IConsoleStanding {
  consoleId: number;
  consoleName: string;
  iconUrl: string | null;
  masteredHardcore: number;
  beatenHardcore: number;
  inProgressHardcore: number;
  masteredSoftcore: number;
  beatenSoftcore: number;
  inProgressSoftcore: number;
  games: number;
}

export interface IAccountStanding {
  rows: IConsoleStanding[];
  /** Null until the first library walk completes. */
  syncedAt: number | null;
}

export interface ISubscription {
  accountId: number;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  isPrimary: boolean;
  pausedAt: number | null;
}

export const dashboardApi = {
  snapshot: () => request<ISnapshot>('/dashboard/snapshot'),

  history: (params: { limit?: number; beforeId?: number; accountId?: number } = {}) => {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined) query.set(key, String(value));
    }
    const suffix = query.size > 0 ? `?${query}` : '';
    return request<IAchievement[]>(`/dashboard/history${suffix}`);
  },

  catchUp: () =>
    request<{ achievements: IAchievement[]; unreadCount: number; latestEventId: number }>(
      '/dashboard/catch-up',
    ),

  acknowledge: (upToEventId?: number) =>
    request<{ unreadCount: number }>('/dashboard/catch-up/ack', {
      method: 'POST',
      body: { upToEventId },
    }),

  completion: (accountId: number) =>
    request<IAccountStanding>(`/dashboard/completion?accountId=${accountId}`),
};

/** RetroAchievements' own classification; null for the unclassified majority. */
export type TAchievementType = 'progression' | 'win_condition' | 'missable' | null;

export interface IGameSummary {
  gameId: number;
  title: string;
  icon: string | null;
  consoleId: number | null;
  consoleName: string | null;
  numAchievements: number;
  numDistinctPlayersCasual: number;
  numDistinctPlayersHardcore: number;
  updatedAt: number;
}

export interface IGameAchievement {
  achievementId: number;
  title: string;
  description: string;
  points: number;
  trueRatio: number;
  badgeName: string | null;
  type: TAchievementType;
  /** RetroAchievements' own order. The screen freezes it; see GameDetail. */
  displayOrder: number;
  numAwarded: number;
  numAwardedHardcore: number;
  earnedAt: number | null;
  earnedHardcoreAt: number | null;
}

export interface IGameDetail {
  game: IGameSummary;
  player: {
    accountId: number;
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
  };
  achievements: IGameAchievement[];
  /** True when RetroAchievements could not be reached and this is cached data. */
  stale: boolean;
}

export const gamesApi = {
  detail: (gameId: number, accountId: number) =>
    request<IGameDetail>(`/games/${gameId}?accountId=${accountId}`),
};

export const subscriptionsApi = {
  list: () => request<ISubscription[]>('/subscriptions'),

  add: (raUsername: string) =>
    request<{ accountId: number; username: string }>('/subscriptions', {
      method: 'POST',
      body: { raUsername },
    }),

  remove: (accountId: number) => request<null>(`/subscriptions/${accountId}`, { method: 'DELETE' }),
};

export const healthApi = {
  check: () => request<{ status: string; uptime: number }>('/health'),
};
