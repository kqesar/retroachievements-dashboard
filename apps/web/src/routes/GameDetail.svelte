<script lang="ts">
import { untrack } from 'svelte';
import AppShell from '../components/AppShell.svelte';
import RaProfileLink from '../components/RaProfileLink.svelte';
import {
  gamesApi,
  type IGameAchievement,
  type IGameDetail,
  type TAchievementType,
} from '../lib/api/endpoints.ts';
import {
  applyFilters,
  DEFAULT_FILTERS,
  earnedAt,
  FILTERABLE_TYPES,
  type IGameFilters,
  isEarned,
  rarity,
  summarise,
  type TModeFilter,
  type TSort,
  type TStatusFilter,
} from '../lib/dashboard/game-filters.ts';
import { dt, n, rt, t } from '../lib/i18n/index.svelte.ts';
import { routeParams } from '../lib/router/router.svelte.ts';
import { dashboard } from '../lib/stores/dashboard.svelte.ts';
import styles from './GameDetail.module.css';

const accountId = $derived(Number(routeParams().accountId));
const gameId = $derived(Number(routeParams().gameId));

let detail = $state<IGameDetail | null>(null);
let loading = $state(true);
let failed = $state(false);
let filters = $state<IGameFilters>({ ...DEFAULT_FILTERS });
/** Announced politely when an unlock lands, instead of moving the viewport. */
let announcement = $state('');

/**
 * Newest event id already known when this screen opened.
 *
 * The ticker keeps the last 40 unlocks, so on mount it usually already holds
 * this game's past unlocks. Without a baseline the live region would announce
 * one of them the moment the page renders — a screen reader would hear
 * "achievement unlocked" for something that happened an hour ago. Only ids
 * above this line arrived while the user was watching.
 *
 * A plain `let`: it gates an announcement, it is never rendered.
 */
let announcedFrom = 0;

$effect(() => {
  const [account, game] = [accountId, gameId];
  if (!Number.isFinite(account) || !Number.isFinite(game)) {
    failed = true;
    loading = false;
    return;
  }

  // Untracked, or every new ticker entry would re-trigger the fetch below.
  announcedFrom = untrack(() =>
    dashboard.ticker.reduce(
      (max, entry) =>
        entry.accountId === account && entry.gameId === game ? Math.max(max, entry.eventId) : max,
      0,
    ),
  );
  announcement = '';

  let cancelled = false;
  loading = true;
  failed = false;

  gamesApi
    .detail(game, account)
    .then((result) => {
      if (cancelled) return;
      detail = result;
      loading = false;
    })
    .catch(() => {
      if (cancelled) return;
      failed = true;
      loading = false;
    });

  return () => {
    cancelled = true;
  };
});

/**
 * Merges live unlocks into the loaded catalogue.
 *
 * The SSE stream is owned by App.svelte and stays open across navigation, so
 * an unlock for this game lands in `dashboard.ticker` while the page is open.
 * Merging by achievement id — rather than refetching — is what keeps the list
 * identical except for the one row that changed, and costs no request.
 */
const achievements = $derived.by<IGameAchievement[]>(() => {
  if (!detail) return [];

  const live = new Map<number, number>();
  for (const entry of dashboard.ticker) {
    if (entry.accountId === accountId && entry.gameId === gameId) {
      live.set(entry.achievementId, entry.earnedAt);
    }
  }
  if (live.size === 0) return detail.achievements;

  return detail.achievements.map((achievement) => {
    const at = live.get(achievement.achievementId);
    if (at === undefined) return achievement;
    return {
      ...achievement,
      earnedAt: achievement.earnedAt ?? at,
      earnedHardcoreAt: achievement.earnedHardcoreAt ?? at,
    };
  });
});

const totalPlayers = $derived(detail?.game.numDistinctPlayersCasual ?? 0);
/** Header figures reflect the whole set, never the filtered view. */
const totals = $derived(summarise(achievements, filters.mode));
const visible = $derived(applyFilters(achievements, filters, totalPlayers));

const raGameUrl = $derived(`https://retroachievements.org/game/${gameId}`);

// Announce a live unlock without stealing focus or moving the viewport.
$effect(() => {
  const newest = dashboard.ticker.find(
    (entry) => entry.accountId === accountId && entry.gameId === gameId,
  );
  if (newest && newest.eventId > announcedFrom) {
    announcedFrom = newest.eventId;
    announcement = t('game_unlocked_announcement', { title: newest.title });
  }
});

function toggleType(type: TAchievementType): void {
  const types = filters.types.includes(type)
    ? filters.types.filter((entry) => entry !== type)
    : [...filters.types, type];
  filters = { ...filters, types };
}

function typeClass(type: TAchievementType): string {
  // CSS Modules types every class as possibly undefined, so each branch falls
  // back to the empty string rather than printing "undefined" into class=.
  if (type === 'missable') return styles.tagMissable ?? '';
  if (type === 'progression') return styles.tagProgression ?? '';
  if (type === 'win_condition') return styles.tagWin ?? '';
  return '';
}

function rarityLabel(achievement: IGameAchievement): string | null {
  const share = rarity(achievement, totalPlayers);
  if (share === null) return null;
  return t('game_rarity', { percent: (share * 100).toFixed(share < 0.01 ? 2 : 1) });
}

const STATUSES: TStatusFilter[] = ['all', 'earned', 'locked'];
const MODES: TModeFilter[] = ['all', 'hardcore', 'softcore'];
const SORTS: TSort[] = ['default', 'points', 'rarity', 'earned'];
</script>

<AppShell>
  {#if loading}
    <p class={styles.empty}>{t('dashboard_loading')}</p>
  {:else if failed || !detail}
    <p class={styles.empty} role="alert">{t('game_not_found')}</p>
  {:else}
    <header class={styles.header}>
      {#if detail.game.icon}
        <img
          class={styles.icon}
          src="https://media.retroachievements.org{detail.game.icon}"
          alt=""
        />
      {:else}
        <span class={styles.icon} aria-hidden="true"></span>
      {/if}

      <div class={styles.identity}>
        <h1 class={styles.title}>{detail.game.title}</h1>
        <div class={styles.subtitle}>
          {#if detail.game.consoleName}
            <span class={styles.console}>{detail.game.consoleName}</span>
          {/if}
          <RaProfileLink
            username={detail.player.username}
            label={detail.player.displayName}
          />
          <!-- The single, explicit way out to RetroAchievements. Game titles
               everywhere else in the app navigate internally. -->
          <a class={styles.external} href={raGameUrl} target="_blank" rel="noopener noreferrer">
            {t('game_view_on_ra')}<span aria-hidden="true"> ↗</span><span class="sr-only"
              >{t('opens_in_new_tab')}</span
            >
          </a>
        </div>
      </div>
    </header>

    {#if detail.stale}
      <p class={styles.notice} role="status">{t('game_stale_notice')}</p>
    {/if}

    <div class={styles.stats}>
      <div class={styles.stat}>
        <span class="{styles.statValue} numeric">{totals.earned}&nbsp;/&nbsp;{totals.total}</span>
        <span class={styles.statLabel}>{t('game_stat_achievements')}</span>
      </div>
      <div class={styles.stat}>
        <span class="{styles.statValue} numeric">{totals.percent}&nbsp;%</span>
        <span class={styles.statLabel}>{t('game_stat_completion')}</span>
      </div>
      <div class={styles.stat}>
        <span class="{styles.statValue} numeric">
          {n(totals.pointsEarned)}&nbsp;/&nbsp;{n(totals.pointsTotal)}
        </span>
        <span class={styles.statLabel}>{t('game_stat_points')}</span>
      </div>
      <div class="{styles.stat} {totals.missablesLeft > 0 ? styles.statWarn : ''}">
        <span class="{styles.statValue} numeric">{totals.missablesLeft}</span>
        <span class={styles.statLabel}>{t('game_stat_missables_left')}</span>
      </div>
    </div>

    <div
      class={styles.gauge}
      role="progressbar"
      aria-valuenow={totals.earned}
      aria-valuemin="0"
      aria-valuemax={totals.total}
      aria-label={detail.game.title}
    >
      <div class={styles.gaugeFill} style="width: {totals.percent}%"></div>
    </div>

    <div class={styles.filters}>
      <div class={styles.group} role="group" aria-label={t('game_filter_status')}>
        <span class={styles.groupLabel}>{t('game_filter_status')}</span>
        <div class={styles.chips}>
          {#each STATUSES as status (status)}
            <button
              class="{styles.chip} {filters.status === status ? styles.chipActive : ''}"
              type="button"
              aria-pressed={filters.status === status}
              onclick={() => (filters = { ...filters, status })}
            >
              {t(`game_status_${status}`)}
            </button>
          {/each}
        </div>
      </div>

      <div class={styles.group} role="group" aria-label={t('game_filter_mode')}>
        <span class={styles.groupLabel}>{t('game_filter_mode')}</span>
        <div class={styles.chips}>
          {#each MODES as mode (mode)}
            <button
              class="{styles.chip} {filters.mode === mode ? styles.chipActive : ''}"
              type="button"
              aria-pressed={filters.mode === mode}
              onclick={() => (filters = { ...filters, mode })}
            >
              {t(`game_mode_${mode}`)}
            </button>
          {/each}
        </div>
      </div>

      <div class={styles.group} role="group" aria-label={t('game_filter_type')}>
        <span class={styles.groupLabel}>{t('game_filter_type')}</span>
        <div class={styles.chips}>
          {#each FILTERABLE_TYPES as type (type)}
            <button
              class="{styles.chip} {filters.types.includes(type) ? styles.chipActive : ''}"
              type="button"
              aria-pressed={filters.types.includes(type)}
              onclick={() => toggleType(type)}
            >
              {t(`game_type_${type}`)}
            </button>
          {/each}
        </div>
      </div>

      <div class={styles.group}>
        <label class={styles.groupLabel} for="game-sort">{t('game_sort')}</label>
        <select
          id="game-sort"
          class={styles.select}
          value={filters.sort}
          onchange={(event) =>
            (filters = { ...filters, sort: event.currentTarget.value as TSort })}
        >
          {#each SORTS as option (option)}
            <option value={option}>{t(`game_sort_${option}`)}</option>
          {/each}
        </select>
      </div>
    </div>

    <!-- Live unlocks are spoken, not scrolled to: moving the viewport under a
         reader is exactly what this screen must never do. -->
    <p class="sr-only" role="status" aria-live="polite">{announcement}</p>

    {#if visible.length === 0}
      <p class={styles.empty}>{t('game_no_match')}</p>
    {:else}
      <ul class={styles.list}>
        {#each visible as achievement (achievement.achievementId)}
          {@const unlocked = isEarned(achievement, filters.mode)}
          {@const at = earnedAt(achievement)}
          <li class="{styles.item} {unlocked ? styles.itemEarned : ''}">
            {#if achievement.badgeName}
              <img
                class="{styles.badge} {unlocked ? '' : styles.badgeLocked}"
                src="https://media.retroachievements.org/Badge/{achievement.badgeName}.png"
                alt=""
                loading="lazy"
              />
            {:else}
              <span class={styles.badge} aria-hidden="true"></span>
            {/if}

            <div class={styles.body}>
              <div class={styles.itemTitle}>{achievement.title}</div>
              <div class={styles.description}>{achievement.description}</div>
              <div class={styles.meta}>
                {#if achievement.type}
                  <span class="{styles.tag} {typeClass(achievement.type)}">
                    {t(`game_type_${achievement.type}`)}
                  </span>
                {/if}
                {#if rarityLabel(achievement)}
                  <span class="numeric">{rarityLabel(achievement)}</span>
                {/if}
                {#if achievement.earnedHardcoreAt}
                  <span>{t('mode_hardcore')}</span>
                {/if}
                {#if at !== null}
                  <time datetime={new Date(at).toISOString()}>
                    {rt(new Date(at))} · {dt(new Date(at))}
                  </time>
                {/if}
              </div>
            </div>

            <span class="{styles.points} {unlocked ? '' : styles.pointsLocked} numeric">
              {unlocked ? '+' : ''}{achievement.points}
            </span>
          </li>
        {/each}
      </ul>
    {/if}
  {/if}
</AppShell>
