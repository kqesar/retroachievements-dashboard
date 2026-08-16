import type { IRoute } from './router.svelte.ts';

/**
 * Declaration order matters: `resolveRoute` returns the first match, so the
 * catch-all must stay last.
 *
 * Each `load` is a dynamic import, which is what makes Vite emit a separate
 * chunk per route — the login screen never ships the dashboard bundle.
 */
export const ROUTES: readonly IRoute[] = [
  {
    path: '/login',
    load: () => import('../../routes/Login.svelte'),
    anonymousOnly: true,
  },
  {
    path: '/onboarding',
    load: () => import('../../routes/Onboarding.svelte'),
    requiresAuth: true,
    // Reachable *because* credentials are missing, so it must opt out of the
    // guard that sends everyone else here.
    skipOnboardingGuard: true,
  },
  {
    path: '/',
    load: () => import('../../routes/Dashboard.svelte'),
    requiresAuth: true,
  },
  {
    path: '/catch-up',
    load: () => import('../../routes/CatchUp.svelte'),
    requiresAuth: true,
  },
  {
    path: '/history',
    load: () => import('../../routes/History.svelte'),
    requiresAuth: true,
  },
  {
    path: '/settings',
    load: () => import('../../routes/Settings.svelte'),
    requiresAuth: true,
    // Settings must stay reachable so a user can fix a revoked key.
    skipOnboardingGuard: true,
  },
  {
    path: '/:rest',
    load: () => import('../../routes/NotFound.svelte'),
  },
];
