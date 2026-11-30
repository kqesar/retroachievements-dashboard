<script lang="ts">
import type { IAchievement, IGameProgress, IPlayerCard } from '../lib/api/endpoints.ts';
import { isLibraryPanelOpen, setLibraryPanelOpen } from '../lib/dashboard/library-panel.svelte.ts';
import { imgFallback } from '../lib/dom/img-fallback.ts';
import { n, rt, t } from '../lib/i18n/index.svelte.ts';
import Link from '../lib/router/Link.svelte';
import { dashboard } from '../lib/stores/dashboard.svelte.ts';
import styles from './PlayerCard.module.css';
import RaProfileLink from './RaProfileLink.svelte';

interface IProps {
  player: IPlayerCard;
  progress: IGameProgress | undefined;
  /*
   * Narrowed to the three fields this card reads, rather than the whole
   * `IAchievement`. The caller passes a live-feed entry, which deliberately has
   * no row id — see `ITickerEntry` — and asking for one here would drag that
   * distinction into a component that does not care about it.
   */
  lastAchievement: Pick<IAchievement, 'badgeName' | 'title' | 'earnedAt'> | undefined;
}

const { player, progress, lastAchievement }: IProps = $props();

const badgeUrl = $derived(
  lastAchievement?.badgeName
    ? `https://media.retroachievements.org/Badge/${lastAchievement.badgeName}.png`
    : null,
);

const percent = $derived(
  progress && progress.total > 0 ? Math.round((progress.earned / progress.total) * 100) : 0,
);

const locked = $derived(progress ? dashboard.lockedFor(progress.gameId) : []);

const standing = $derived(dashboard.standingFor(player.accountId));

// One shared preference, so toggling one card moves every card at once.
const libraryOpen = $derived(isLibraryPanelOpen());

function persistLibraryOpen(event: Event): void {
  setLibraryPanelOpen((event.currentTarget as HTMLDetailsElement).open);
}
</script>

<article
  class="{styles.card} {player.isPrimary ? styles.primary : ''} {player.pausedAt
    ? styles.paused
    : ''} {dashboard.isFlashing(player.accountId) ? styles.flash : ''}"
>
  <header class={styles.header}>
    {#if player.avatarUrl}
      <img
        class={styles.avatar}
        src="https://media.retroachievements.org{player.avatarUrl}"
        alt=""
        loading="lazy"
        use:imgFallback
      />
    {:else}
      <span class={styles.avatar} aria-hidden="true"></span>
    {/if}

    <div class={styles.identity}>
      <!-- h2: the card sits directly under the dashboard's h1, and the ticker
           beside it is an h2 too. h3 here skipped a level. -->
      <h2 class={styles.name}>
        <RaProfileLink username={player.username} label={player.displayName} />
      </h2>
      <span class="{styles.rank} numeric">
        {#if player.rank}
          #{n(player.rank)}{#if player.totalRanked}&nbsp;/&nbsp;{n(player.totalRanked)}{/if}
        {:else}
          —
        {/if}
      </span>
    </div>

    {#if player.pausedAt}
      <span class={styles.pausedBadge}>{t('player_paused')}</span>
    {/if}
  </header>

  <div class={styles.stats}>
    <div class={styles.stat}>
      <span class="{styles.statValue} numeric">{n(player.pointsHardcore)}</span>
      <span class={styles.statLabel}>{t('player_hardcore')}</span>
    </div>
    <div class={styles.stat}>
      <span class="{styles.statValue} numeric">{n(player.pointsSoftcore)}</span>
      <span class={styles.statLabel}>{t('player_softcore')}</span>
    </div>
    <div class={styles.stat}>
      <span class="{styles.statValue} numeric">{n(player.retroPoints)}</span>
      <span class={styles.statLabel}>{t('player_retropoints')}</span>
    </div>
  </div>

  {#if progress}
    <div class={styles.game}>
      <div class={styles.gameTitle}>
        <!-- Internal, always: our per-game view is richer than RA's. The one
             link out to RetroAchievements lives on that page. -->
        <Link
          href="/player/{player.accountId}/game/{progress.gameId}"
          class={styles.gameName}
        >
          {progress.gameTitle}
        </Link>
        <span class="numeric">{progress.earned}&nbsp;/&nbsp;{progress.total}</span>
      </div>
      <div
        class={styles.gauge}
        role="progressbar"
        aria-valuenow={progress.earned}
        aria-valuemin="0"
        aria-valuemax={progress.total}
        aria-label={progress.gameTitle}
      >
        <div class={styles.gaugeFill} style="width: {percent}%"></div>
      </div>

      {#if locked.length > 0}
        <details class={styles.missing}>
          <summary class={styles.missingSummary}>
            {t('player_missing_achievements', { count: locked.length })}
          </summary>
          <ul class={styles.missingList}>
            {#each locked as achievement (achievement.achievementId)}
              <li class={styles.missingItem}>
                <span>{achievement.title}</span>
                <span class="numeric">{achievement.points}&nbsp;pts</span>
              </li>
            {/each}
          </ul>
        </details>
      {/if}
    </div>
  {/if}

  {#if standing}
    <!--
      A native <details>: the open/closed state is remembered per browser, and
      the summary line alone answers the question most of the time. Full
      per-console detail lives on /library rather than inflating every card.
    -->
    <details class={styles.library} open={libraryOpen} ontoggle={persistLibraryOpen}>
      <summary class={styles.librarySummary}>
        <span>{t('library_title')}</span>
        <!--
          U+FE0E forces text presentation: without it the hourglass renders as a
          colour emoji next to two monochrome glyphs, which reads as a mistake.
          The glyphs are decorative — the meaning is in the .sr-only words.
        -->
        <span class="{styles.libraryFigures} numeric">
          {n(standing.mastered)}<span aria-hidden="true">&nbsp;★&#xFE0E;</span><span class="sr-only"
            >&nbsp;{t('library_mastered')}</span
          >
          · {n(standing.beaten)}<span aria-hidden="true">&nbsp;⚔&#xFE0E;</span><span class="sr-only"
            >&nbsp;{t('library_beaten')}</span
          >
          · {n(standing.inProgress)}<span aria-hidden="true">&nbsp;⧗&#xFE0E;</span><span
            class="sr-only">&nbsp;{t('library_in_progress')}</span
          >
        </span>
      </summary>
      <Link href="/library" class={styles.libraryLink}>{t('library_see_all')}</Link>
    </details>
  {/if}

  {#if lastAchievement}
    <div class={styles.lastAchievement}>
      {#if badgeUrl}
        <img class={styles.badge} src={badgeUrl} alt="" loading="lazy" use:imgFallback />
      {/if}
      <span>{lastAchievement.title}</span>
      <span class={styles.rank}>· {rt(new Date(lastAchievement.earnedAt))}</span>
    </div>
  {:else}
    <p class={styles.empty}>{t('player_no_achievement')}</p>
  {/if}
</article>
