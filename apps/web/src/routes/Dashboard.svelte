<script lang="ts">
import AppShell from '../components/AppShell.svelte';
import EventTicker from '../components/EventTicker.svelte';
import PlayerCard from '../components/PlayerCard.svelte';
import { t } from '../lib/i18n/index.svelte.ts';
import Link from '../lib/router/Link.svelte';
import {
  connectStream,
  dashboard,
  disconnectStream,
  loadSnapshot,
} from '../lib/stores/dashboard.svelte.ts';
import styles from './Dashboard.module.css';

let loading = $state(true);
let failed = $state(false);

$effect(() => {
  loadSnapshot()
    .then(() => {
      // Only after the snapshot, so the stream can resume from its event id and
      // nothing that lands in between is lost.
      connectStream();
      loading = false;
    })
    .catch(() => {
      failed = true;
      loading = false;
    });

  return () => disconnectStream();
});

/** Most recent progress entry per account, for the card's current game. */
const progressByAccount = $derived.by(() => {
  const map = new Map<number, (typeof dashboard.progress)[number]>();
  for (const entry of dashboard.progress) {
    if (!map.has(entry.accountId)) map.set(entry.accountId, entry);
  }
  return map;
});

const lastAchievementByAccount = $derived.by(() => {
  const map = new Map<number, (typeof dashboard.ticker)[number]>();
  for (const entry of dashboard.ticker) {
    if (!map.has(entry.accountId)) map.set(entry.accountId, entry);
  }
  return map;
});
</script>

<AppShell>
  <div class={styles.header}>
    <h1 class={styles.title}>{t('dashboard_title')}</h1>
    {#if dashboard.players.length > 0}
      <span class={styles.count}>{t('tracked_accounts', { count: dashboard.players.length })}</span>
    {/if}
  </div>

  {#if dashboard.unreadCount > 0}
    <Link href="/catch-up" class={styles.catchUpBanner}>
      <span>{t('missed_achievements', { count: dashboard.unreadCount })}</span>
      <span class={styles.catchUpArrow} aria-hidden="true">→</span>
    </Link>
  {/if}

  {#if loading}
    <p class={styles.empty}>{t('dashboard_loading')}</p>
  {:else if failed}
    <p class={styles.empty} role="alert">{t('generic_error')}</p>
  {:else if dashboard.players.length === 0}
    <p class={styles.empty}>{t('dashboard_empty')}</p>
  {:else}
    <div class={styles.layout}>
      <div class={styles.grid}>
        {#each dashboard.players as player (player.accountId)}
          <PlayerCard
            {player}
            progress={progressByAccount.get(player.accountId)}
            lastAchievement={lastAchievementByAccount.get(player.accountId)}
          />
        {/each}
      </div>

      <EventTicker />
    </div>
  {/if}
</AppShell>
