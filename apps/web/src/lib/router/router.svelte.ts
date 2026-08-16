import type { Component } from 'svelte';
import { resolveRoute } from './match.ts';

export interface IRoute {
  path: string;
  load: () => Promise<{ default: Component<Record<string, never>> }>;
  /** Redirects anonymous visitors to /login, preserving the destination. */
  requiresAuth?: boolean;
  /** Only reachable while signed out (the login screen). */
  anonymousOnly?: boolean;
  /** Stays reachable even when RA credentials are still missing. */
  skipOnboardingGuard?: boolean;
}

let pathname = $state(globalThis.location?.pathname ?? '/');
let params = $state<Record<string, string>>({});

export function currentPath(): string {
  return pathname;
}

export function routeParams(): Record<string, string> {
  return params;
}

export function navigate(to: string, options: { replace?: boolean } = {}): void {
  if (to === pathname + globalThis.location.search) return;

  if (options.replace) globalThis.history.replaceState({}, '', to);
  else globalThis.history.pushState({}, '', to);

  pathname = globalThis.location.pathname;
}

/**
 * Registers the back/forward handler. Called once at startup — without it the
 * browser would change the URL without the app ever noticing.
 */
export function startRouter(): void {
  globalThis.addEventListener('popstate', () => {
    pathname = globalThis.location.pathname;
  });
  pathname = globalThis.location.pathname;
}

export function matchCurrent(routes: readonly IRoute[]): IRoute | null {
  const resolved = resolveRoute(routes, pathname);
  params = resolved?.params ?? {};
  return resolved?.route ?? null;
}

/** Reads `?next=` so a guarded redirect can return the user where they aimed. */
export function nextTarget(fallback = '/'): string {
  const next = new URLSearchParams(globalThis.location.search).get('next');
  // Only same-site paths: an absolute URL here would be an open redirect.
  if (next?.startsWith('/') && !next.startsWith('//')) return next;
  return fallback;
}
