<script lang="ts">
import type { Component } from 'svelte';
import { isAuthenticated, needsOnboarding, sessionState } from '../stores/session.svelte.ts';
import { matchCurrent, navigate, nextTarget } from './router.svelte.ts';
import { ROUTES } from './routes.ts';

let resolved = $state<Component<Record<string, never>> | null>(null);

$effect(() => {
  const route = matchCurrent(ROUTES);
  // Hold rendering until the session is known, so a guard never bounces an
  // authenticated user to /login just because the check has not returned yet.
  if (sessionState() === 'unknown' || !route) return;

  if (route.requiresAuth && !isAuthenticated()) {
    const target = globalThis.location.pathname + globalThis.location.search;
    navigate(`/login?next=${encodeURIComponent(target)}`, { replace: true });
    return;
  }

  if (route.anonymousOnly && isAuthenticated()) {
    navigate(nextTarget('/'), { replace: true });
    return;
  }

  // Nothing works without RA credentials, so collect them before anything else.
  if (route.requiresAuth && !route.skipOnboardingGuard && needsOnboarding()) {
    navigate('/onboarding', { replace: true });
    return;
  }

  let cancelled = false;
  route.load().then((module) => {
    if (!cancelled) resolved = module.default;
  });
  return () => {
    cancelled = true;
  };
});

const Resolved = $derived(resolved);
</script>

{#if Resolved}
  <Resolved />
{/if}
