import { describe, expect, it } from 'vitest';
import { guardRedirect, type ISessionFacts, PASSWORD_CHANGE_PATH } from './guard.ts';

const PRIVATE = { path: '/history', requiresAuth: true };
const ONBOARDING = { path: '/onboarding', requiresAuth: true, skipOnboardingGuard: true };
const SETTINGS = { path: '/settings', requiresAuth: true, skipOnboardingGuard: true };
const PASSWORD_SCREEN = {
  path: PASSWORD_CHANGE_PATH,
  requiresAuth: true,
  skipOnboardingGuard: true,
};
const LOGIN = { path: '/login', anonymousOnly: true };
const NOT_FOUND = { path: '/:rest' };

const SIGNED_IN: ISessionFacts = {
  authenticated: true,
  mustChangePassword: false,
  needsOnboarding: false,
};
/** What the seeded administrator looks like at first sign-in. */
const FIRST_LOGIN: ISessionFacts = {
  authenticated: true,
  mustChangePassword: true,
  needsOnboarding: true,
};

describe('guardRedirect', () => {
  it('sends an anonymous visitor to sign in, remembering the destination', () => {
    const anonymous = { authenticated: false, mustChangePassword: false, needsOnboarding: false };
    expect(guardRedirect(PRIVATE, anonymous, '/history?player=1', '/')).toBe(
      '/login?next=%2Fhistory%3Fplayer%3D1',
    );
  });

  it('renders a private route for a signed-in user with nothing pending', () => {
    expect(guardRedirect(PRIVATE, SIGNED_IN, '/history', '/')).toBeNull();
  });

  it('confines a pending password change to its screen, remembering the destination', () => {
    expect(guardRedirect(PRIVATE, FIRST_LOGIN, '/history', '/')).toBe(
      `${PASSWORD_CHANGE_PATH}?next=%2Fhistory`,
    );
  });

  // Every API call these screens make would be refused with a 403, onboarding's
  // credentials call included, so none of the opt-outs may apply.
  it.each([ONBOARDING, SETTINGS])('leaves no exception for $path', (route) => {
    expect(guardRedirect(route, FIRST_LOGIN, route.path, '/')).toBe(
      `${PASSWORD_CHANGE_PATH}?next=${encodeURIComponent(route.path)}`,
    );
  });

  it('puts the password change before onboarding', () => {
    expect(guardRedirect(PASSWORD_SCREEN, FIRST_LOGIN, PASSWORD_CHANGE_PATH, '/')).toBeNull();
  });

  it('releases the user to their destination once the password has changed', () => {
    const changed = { ...FIRST_LOGIN, mustChangePassword: false };
    expect(guardRedirect(PASSWORD_SCREEN, changed, PASSWORD_CHANGE_PATH, '/history')).toBe(
      '/history',
    );
  });

  it('hands over to onboarding once the password has changed, if no key is stored yet', () => {
    const changed = { ...FIRST_LOGIN, mustChangePassword: false };
    expect(guardRedirect(PRIVATE, changed, '/history', '/')).toBe('/onboarding');
  });

  it('moves a signed-in user off the login screen', () => {
    expect(guardRedirect(LOGIN, SIGNED_IN, '/login?next=%2Fhistory', '/history')).toBe('/history');
  });

  it('leaves public routes alone', () => {
    expect(guardRedirect(NOT_FOUND, FIRST_LOGIN, '/nowhere', '/')).toBeNull();
  });
});
