<script lang="ts">
import AchievementList from '../components/AchievementList.svelte';
import AppShell from '../components/AppShell.svelte';
import {
  dashboardApi,
  type IAchievement,
  type ISubscription,
  subscriptionsApi,
} from '../lib/api/endpoints.ts';
import { t } from '../lib/i18n/index.svelte.ts';
import styles from './Page.module.css';

const PAGE_SIZE = 50;

let achievements = $state<IAchievement[]>([]);
let accounts = $state<ISubscription[]>([]);
let accountFilter = $state<number | 'all'>('all');
let loading = $state(true);
let loadingMore = $state(false);
let exhausted = $state(false);

$effect(() => {
  subscriptionsApi
    .list()
    .then((list) => {
      accounts = list;
    })
    .catch(() => {
      accounts = [];
    });
});

// Re-runs whenever the filter changes, resetting cursor pagination.
$effect(() => {
  const filter = accountFilter;
  loading = true;
  exhausted = false;

  dashboardApi
    .history({ limit: PAGE_SIZE, accountId: filter === 'all' ? undefined : filter })
    .then((page) => {
      achievements = page;
      exhausted = page.length < PAGE_SIZE;
      loading = false;
    })
    .catch(() => {
      achievements = [];
      loading = false;
    });
});

async function loadMore(): Promise<void> {
  if (loadingMore || exhausted) return;
  loadingMore = true;

  try {
    // Cursor pagination on the achievement id: stays cheap however deep the
    // history goes, unlike an OFFSET that has to walk every skipped row.
    const oldest = achievements.at(-1);
    const page = await dashboardApi.history({
      limit: PAGE_SIZE,
      beforeId: oldest?.id,
      accountId: accountFilter === 'all' ? undefined : accountFilter,
    });

    achievements = [...achievements, ...page];
    exhausted = page.length < PAGE_SIZE;
  } finally {
    loadingMore = false;
  }
}
</script>

<AppShell>
  <h1 class={styles.title}>{t('history_title')}</h1>

  <div class={styles.field}>
    <label class={styles.label} for="account-filter">{t('history_filter_player')}</label>
    <select
      id="account-filter"
      class={styles.input}
      value={accountFilter}
      onchange={(event) => {
        const value = event.currentTarget.value;
        accountFilter = value === 'all' ? 'all' : Number(value);
      }}
    >
      <option value="all">{t('history_filter_all')}</option>
      {#each accounts as account (account.accountId)}
        <option value={account.accountId}>{account.displayName ?? account.username}</option>
      {/each}
    </select>
  </div>

  {#if loading}
    <p class={styles.placeholder}>{t('dashboard_loading')}</p>
  {:else if achievements.length === 0}
    <p class={styles.placeholder}>{t('history_empty')}</p>
  {:else}
    <AchievementList {achievements} />

    {#if !exhausted}
      <button class={styles.button} type="button" disabled={loadingMore} onclick={loadMore}>
        {loadingMore ? t('dashboard_loading') : t('history_load_more')}
      </button>
    {/if}
  {/if}
</AppShell>
