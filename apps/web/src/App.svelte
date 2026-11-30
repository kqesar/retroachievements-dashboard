<script lang="ts">
import Router from './lib/router/Router.svelte';
import { ensureDashboardLoaded, resetDashboard } from './lib/stores/dashboard.svelte.ts';
import { isAuthenticated, mustChangePassword, sessionState } from './lib/stores/session.svelte.ts';

/*
 * The live stream belongs to the session, not to a screen.
 *
 * It used to be opened by Dashboard.svelte and closed when that component
 * unmounted, so navigating anywhere else silently killed real time. Owning it
 * here means one EventSource per tab for as long as the user is signed in —
 * which is what lets the per-game view update as unlocks land, and keeps the
 * catch-up badge current on every route.
 */
/*
 * The API refuses the snapshot and the stream until a pending password change
 * is done, so loading waits for the flag to clear. Derived rather than read in
 * the effect: a derived only notifies when its value flips, whereas reading the
 * user directly would tear the stream down on every unrelated session update.
 */
const canLoadDashboard = $derived(isAuthenticated() && !mustChangePassword());

$effect(() => {
  if (!canLoadDashboard) {
    resetDashboard();
    return;
  }

  // Failure is surfaced by `dashboard.status`, which the screens render.
  ensureDashboardLoaded().catch(() => {});

  return () => resetDashboard();
});
</script>

{#if sessionState() === 'unknown'}
  <!-- Session probe is in flight; rendering nothing avoids a login flash for
       users who are in fact already authenticated. -->
  <div aria-busy="true"></div>
{:else}
  <Router />
{/if}
