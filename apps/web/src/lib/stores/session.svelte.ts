import { ApiError } from '../api/client.ts';
import { authApi, type ISessionUser } from '../api/endpoints.ts';

type TAuthState = 'unknown' | 'anonymous' | 'authenticated';

let user = $state<ISessionUser | null>(null);
let authState = $state<TAuthState>('unknown');

export function currentUser(): ISessionUser | null {
  return user;
}

export function sessionState(): TAuthState {
  return authState;
}

export function isAuthenticated(): boolean {
  return authState === 'authenticated';
}

/**
 * Resolved once at startup before the first route renders, so guards never have
 * to decide while the session is still `unknown`.
 */
export async function restoreSession(): Promise<void> {
  try {
    user = await authApi.me();
    authState = 'authenticated';
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 401) {
      console.error('session restore failed', error);
    }
    user = null;
    authState = 'anonymous';
  }
}

export async function login(loginName: string, password: string): Promise<void> {
  user = await authApi.login(loginName, password);
  authState = 'authenticated';
}

export async function logout(): Promise<void> {
  try {
    await authApi.logout();
  } finally {
    user = null;
    authState = 'anonymous';
  }
}

/**
 * True while the API refuses everything but the way out: reading the session,
 * changing the password and signing out.
 */
export function mustChangePassword(): boolean {
  return authState === 'authenticated' && user?.mustChangePassword === true;
}

/**
 * Called after a successful password change. The router reacts to it: the
 * guard releases the user to where they were heading.
 */
export function markPasswordChanged(): void {
  if (user) user = { ...user, mustChangePassword: false };
}

/** Lets the onboarding guard stand down as soon as credentials are accepted. */
export function markCredentialsValid(): void {
  if (user) user = { ...user, raKeyStatus: 'valid' };
}

export function markCredentialsMissing(): void {
  if (user) user = { ...user, raKeyStatus: 'missing' };
}

export function needsOnboarding(): boolean {
  return authState === 'authenticated' && user?.raKeyStatus === 'missing';
}
