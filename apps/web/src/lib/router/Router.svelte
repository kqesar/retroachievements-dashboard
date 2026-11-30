<script lang="ts">
import type { Component } from 'svelte';
import {
  isAuthenticated,
  mustChangePassword,
  needsOnboarding,
  sessionState,
} from '../stores/session.svelte.ts';
import { guardRedirect } from './guard.ts';
import { matchCurrent, navigate, nextTarget } from './router.svelte.ts';
import { ROUTES } from './routes.ts';

let resolved = $state<Component<Record<string, never>> | null>(null);

$effect(() => {
  const route = matchCurrent(ROUTES);
  // Hold rendering until the session is known, so a guard never bounces an
  // authenticated user to /login just because the check has not returned yet.
  if (sessionState() === 'unknown' || !route) return;

  const redirect = guardRedirect(
    route,
    {
      authenticated: isAuthenticated(),
      mustChangePassword: mustChangePassword(),
      needsOnboarding: needsOnboarding(),
    },
    globalThis.location.pathname + globalThis.location.search,
    nextTarget('/'),
  );
  if (redirect) {
    navigate(redirect, { replace: true });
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
