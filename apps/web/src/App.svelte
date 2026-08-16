<script lang="ts">
import Router from './lib/router/Router.svelte';
import { sessionState } from './lib/stores/session.svelte.ts';
</script>

{#if sessionState() === 'unknown'}
  <!-- Session probe is in flight; rendering nothing avoids a login flash for
       users who are in fact already authenticated. -->
  <div aria-busy="true"></div>
{:else}
  <Router />
{/if}
