<script lang="ts">
import AchievementList from '../components/AchievementList.svelte';
import AppShell from '../components/AppShell.svelte';
import { dashboardApi, type IAchievement } from '../lib/api/endpoints.ts';
import { t } from '../lib/i18n/index.svelte.ts';
import { navigate } from '../lib/router/router.svelte.ts';
import { acknowledgeCatchUp } from '../lib/stores/dashboard.svelte.ts';
import styles from './Page.module.css';

let achievements = $state<IAchievement[]>([]);
let loading = $state(true);
let failed = $state(false);
let acknowledging = $state(false);

$effect(() => {
  dashboardApi
    .catchUp()
    .then((result) => {
      achievements = result.achievements;
      loading = false;
    })
    .catch(() => {
      failed = true;
      loading = false;
    });
});

async function handleAcknowledge(): Promise<void> {
  if (acknowledging) return;
  acknowledging = true;
  try {
    // The read marker lives server-side, so dismissing here also dismisses on
    // every other device this user signs in from.
    await acknowledgeCatchUp();
    navigate('/');
  } finally {
    acknowledging = false;
  }
}

const totalPoints = $derived(achievements.reduce((sum, a) => sum + a.points, 0));
</script>

<AppShell>
  <h1 class={styles.title}>{t('catch_up_title')}</h1>

  {#if loading}
    <p class={styles.placeholder}>{t('dashboard_loading')}</p>
  {:else if failed}
    <p class="{styles.notice} {styles.noticeError}" role="alert">{t('generic_error')}</p>
  {:else if achievements.length === 0}
    <p class={styles.placeholder}>{t('catch_up_empty')}</p>
  {:else}
    <p class={styles.notice}>
      {t('catch_up_summary', { count: achievements.length, points: totalPoints })}
    </p>

    <button class={styles.button} type="button" disabled={acknowledging} onclick={handleAcknowledge}>
      {t('catch_up_acknowledge')}
    </button>

    <div style="margin-top: var(--sp-6);">
      <AchievementList {achievements} grouped />
    </div>
  {/if}
</AppShell>
