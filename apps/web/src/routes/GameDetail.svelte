<script lang="ts">
import { untrack } from 'svelte';
import AppShell from '../components/AppShell.svelte';
import RaAchievementLink from '../components/RaAchievementLink.svelte';
import RaProfileLink from '../components/RaProfileLink.svelte';
import {
  gamesApi,
  type IGameAchievement,
  type IGameDetail,
  type TAchievementType,
} from '../lib/api/endpoints.ts';
import {
  applyFilters,
  DEFAULT_DIRECTION,
  DEFAULT_FILTERS,
  earnedAt,
  FILTERABLE_TYPES,
  type IGameFilters,
  type IPlayerCounts,
  isEarned,
  isPristine,
  MODE_FILTERS,
  rarity,
  SORTS,
  STATUS_FILTERS,
  summarise,
  type TSort,
} from '../lib/dashboard/game-filters.ts';
import { parseGameFilters, toSearchParams } from '../lib/dashboard/game-filters-query.ts';
import { imgFallback } from '../lib/dom/img-fallback.ts';
import { dt, n, rt, t } from '../lib/i18n/index.svelte.ts';
import { currentSearch, replaceQuery, routeParams } from '../lib/router/router.svelte.ts';
import { dashboard } from '../lib/stores/dashboard.svelte.ts';
import styles from './GameDetail.module.css';

const accountId = $derived(Number(routeParams().accountId));
const gameId = $derived(Number(routeParams().gameId));

let detail = $state<IGameDetail | null>(null);
let loading = $state(true);
let failed = $state(false);

/*
 * Filters live in the address bar, seeded from it on mount.
 *
 * "Missables I still have left, rarest first" is an answer worth bookmarking
 * and worth sending to someone, and a refresh that silently discarded it was
 * the complaint this replaces. `parseGameFilters` validates, because a query
 * string is text the user can edit — see that module for what breaks without it.
 */
let filters = $state<IGameFilters>(parseGameFilters(new URLSearchParams(currentSearch())));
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
 * Entries carried over from the snapshot report `eventId: 0`, so they cannot
 * raise this line above a real event id. They used to report an `achievements`
 * row id instead — routinely far larger than any event id — which pinned the
 * baseline high enough that no live unlock ever cleared it, and the
 * announcement never fired at all.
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

  // A different game means a different question: re-read the filters from the
  // URL rather than carrying the previous game's view across.
  filters = untrack(() => parseGameFilters(new URLSearchParams(currentSearch())));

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

const players = $derived<IPlayerCounts>({
  casual: detail?.game.numDistinctPlayersCasual ?? 0,
  hardcore: detail?.game.numDistinctPlayersHardcore ?? 0,
});
/** Header figures reflect the whole set, never the filtered view. */
const totals = $derived(summarise(achievements, filters.mode));
const visible = $derived(applyFilters(achievements, filters, players));

const raGameUrl = $derived(`https://retroachievements.org/game/${gameId}`);

/*
 * Mirrors the filters back into the address bar.
 *
 * `replaceQuery` rather than a push: chips adjust the view the user is already
 * on, they are not destinations, and pushing would bury the previous page under
 * one history entry per click.
 */
$effect(() => {
  replaceQuery(toSearchParams(filters));
});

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

/**
 * Picking a sort also resets its direction.
 *
 * Nobody switches to "points" wanting the cheapest achievement first, and
 * "rarest first" is an *ascending* share of players — so carrying the previous
 * column's direction over produces a useless first view roughly half the time.
 * The toggle right next to it is there for the other half.
 */
function selectSort(sort: TSort): void {
  filters = { ...filters, sort, direction: DEFAULT_DIRECTION[sort] };
}

function toggleDirection(): void {
  filters = { ...filters, direction: filters.direction === 'asc' ? 'desc' : 'asc' };
}

function resetFilters(): void {
  filters = { ...DEFAULT_FILTERS };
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
  const share = rarity(achievement, players, filters.mode);
  if (share === null) return null;

  const percent = (share * 100).toFixed(share < 0.01 ? 2 : 1);
  // Named as hardcore only when it *is* the hardcore figure, so the two are
  // never confused for one another — they can differ by an order of magnitude.
  return t(filters.mode === 'hardcore' ? 'game_rarity_hardcore' : 'game_rarity', { percent });
}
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
          use:imgFallback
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
          <!-- The scale behind every rarity percentage on this page. Without it
               "0.4 % of players" is unreadable: 0.4 % of forty is nobody. -->
          <span class={styles.players}>
            {t('game_players', {
              count: detail.game.numDistinctPlayersCasual,
              players: n(detail.game.numDistinctPlayersCasual),
              hardcore: n(detail.game.numDistinctPlayersHardcore),
            })}
          </span>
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
      <!-- RetroAchievements' difficulty-weighted points — the "white" figure
           beside the blue one on RA itself. It is what separates a set that is
           long from a set that is hard. -->
      <div class={styles.stat}>
        <span class="{styles.statValue} numeric">
          {n(totals.retroPointsEarned)}&nbsp;/&nbsp;{n(totals.retroPointsTotal)}
        </span>
        <span class={styles.statLabel}>{t('game_stat_retropoints')}</span>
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
      <div class={styles.group}>
        <label class={styles.groupLabel} for="game-search">{t('game_search')}</label>
        <!--
          type="search" rather than "text": it brings the browser's own clear
          button and the right on-screen keyboard on mobile for free. No submit
          handler and no form — the list narrows as you type, so there is
          nothing to submit.
        -->
        <input
          id="game-search"
          class={styles.search}
          type="search"
          autocomplete="off"
          placeholder={t('game_search_placeholder')}
          value={filters.search}
          oninput={(event) => (filters = { ...filters, search: event.currentTarget.value })}
        />
      </div>

      <div class={styles.group} role="group" aria-label={t('game_filter_status')}>
        <span class={styles.groupLabel}>{t('game_filter_status')}</span>
        <div class={styles.chips}>
          {#each STATUS_FILTERS as status (status)}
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
          {#each MODE_FILTERS as mode (mode)}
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
        <div class={styles.sortRow}>
          <select
            id="game-sort"
            class={styles.select}
            value={filters.sort}
            onchange={(event) => selectSort(event.currentTarget.value as TSort)}
          >
            {#each SORTS as option (option)}
              <option value={option}>{t(`game_sort_${option}`)}</option>
            {/each}
          </select>

          <!--
            The arrow is aria-hidden and the accessible name spells the
            direction out, because "↑" alone tells a screen-reader user nothing
            about which way the list currently runs.
          -->
          <button
            class={styles.chip}
            type="button"
            onclick={toggleDirection}
            title={t(`game_sort_${filters.direction}`)}
          >
            <span aria-hidden="true">{filters.direction === 'asc' ? '↑' : '↓'}</span>
            <span class="sr-only">{t(`game_sort_${filters.direction}`)}</span>
          </button>
        </div>
      </div>

      <!--
        Only offered once something is actually narrowed. A filter that survives
        a refresh needs a visible way out, or a forgotten chip reads as missing
        data on the next visit.
      -->
      {#if !isPristine(filters)}
        <div class={styles.group}>
          <button class={styles.reset} type="button" onclick={resetFilters}>
            {t('game_filters_reset')}
          </button>
        </div>
      {/if}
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
            <!--
              Decorative twin of the title link: clickable with a mouse, but
              taken out of the tab order and hidden from assistive tech so the
              row keeps exactly one stop pointing at exactly one destination.
            -->
            <a
              class={styles.badgeLink}
              href="https://retroachievements.org/achievement/{achievement.achievementId}"
              target="_blank"
              rel="noopener noreferrer"
              tabindex="-1"
              aria-hidden="true"
            >
              {#if achievement.badgeName}
                <img
                  class="{styles.badge} {unlocked ? '' : styles.badgeLocked}"
                  src="https://media.retroachievements.org/Badge/{achievement.badgeName}.png"
                  alt=""
                  loading="lazy"
                  use:imgFallback
                />
              {:else}
                <span class={styles.badge}></span>
              {/if}
            </a>

            <div class={styles.body}>
              <div class={styles.itemTitle}>
                <RaAchievementLink
                  achievementId={achievement.achievementId}
                  title={achievement.title}
                />
              </div>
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
              <!-- RA's own pairing: the flat points, then the weighted ones
                   underneath. The label is spelled out for readers, since the
                   parentheses alone do not say what the second number is. -->
              <span class={styles.retroPoints}>
                ({n(achievement.trueRatio)}<span class="sr-only"
                  >&nbsp;{t('game_stat_retropoints')}</span
                >)
              </span>
            </span>
          </li>
        {/each}
      </ul>
    {/if}
  {/if}
</AppShell>
