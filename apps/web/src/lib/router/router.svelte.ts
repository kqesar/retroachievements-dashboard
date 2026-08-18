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
let search = $state(globalThis.location?.search ?? '');
let params = $state<Record<string, string>>({});

export function currentPath(): string {
  return pathname;
}

/**
 * The current query string, including its leading `?`.
 *
 * Reactive, unlike reading `location.search` directly: a screen that keeps its
 * filters in the URL has to re-read them when the back button rewinds them.
 */
export function currentSearch(): string {
  return search;
}

export function routeParams(): Record<string, string> {
  return params;
}

export function navigate(to: string, options: { replace?: boolean } = {}): void {
  if (to === pathname + globalThis.location.search) return;

  if (options.replace) globalThis.history.replaceState({}, '', to);
  else globalThis.history.pushState({}, '', to);

  syncFromLocation();
}

/**
 * Rewrites only the query string of the current address.
 *
 * `replaceState`, never `pushState`: filter chips are adjustments to the view
 * the user is already on, not destinations. Pushing would mean five chip clicks
 * bury the previous *page* under five history entries the back button has to
 * chew through.
 */
export function replaceQuery(params: URLSearchParams): void {
  const query = params.toString();
  const next =
    query.length > 0 ? `${globalThis.location.pathname}?${query}` : globalThis.location.pathname;

  if (next === globalThis.location.pathname + globalThis.location.search) return;

  globalThis.history.replaceState({}, '', next);
  syncFromLocation();
}

/**
 * Registers the back/forward handler. Called once at startup — without it the
 * browser would change the URL without the app ever noticing.
 */
export function startRouter(): void {
  globalThis.addEventListener('popstate', syncFromLocation);
  syncFromLocation();
}

function syncFromLocation(): void {
  pathname = globalThis.location.pathname;
  search = globalThis.location.search;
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
