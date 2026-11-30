import type { IRoute } from './router.svelte.ts';

/** The only screen a pending password change leaves reachable. */
export const PASSWORD_CHANGE_PATH = '/change-password';

export interface ISessionFacts {
  authenticated: boolean;
  mustChangePassword: boolean;
  needsOnboarding: boolean;
}

type TGuardedRoute = Pick<
  IRoute,
  'path' | 'requiresAuth' | 'anonymousOnly' | 'skipOnboardingGuard'
>;

/**
 * Where a navigation must go instead, or `null` to render the route.
 *
 * The order is the contract: sign-in, then the forced password change, then
 * onboarding. The password change outranks onboarding because the API refuses
 * every other call until it is done, the credentials call onboarding makes
 * included (see docs/security.md).
 *
 * `here` is the current path and query, carried as `?next=` so a detour ends
 * where the user was heading; `next` is that value already read back.
 */
export function guardRedirect(
  route: TGuardedRoute,
  session: ISessionFacts,
  here: string,
  next: string,
): string | null {
  if (route.requiresAuth && !session.authenticated) {
    return `/login?next=${encodeURIComponent(here)}`;
  }

  if (route.anonymousOnly && session.authenticated) return next;

  const onPasswordScreen = route.path === PASSWORD_CHANGE_PATH;
  if (route.requiresAuth && session.mustChangePassword && !onPasswordScreen) {
    return `${PASSWORD_CHANGE_PATH}?next=${encodeURIComponent(here)}`;
  }
  // Also what moves the user on once the change succeeds.
  if (onPasswordScreen && !session.mustChangePassword) return next;

  // Nothing works without RA credentials, so collect them before anything else.
  if (route.requiresAuth && !route.skipOnboardingGuard && session.needsOnboarding) {
    return '/onboarding';
  }

  return null;
}
