<script lang="ts">
import type { IAchievement, IGameProgress, IPlayerCard } from '../lib/api/endpoints.ts';
import { n, rt, t } from '../lib/i18n/index.svelte.ts';
import { dashboard } from '../lib/stores/dashboard.svelte.ts';
import styles from './PlayerCard.module.css';

interface IProps {
  player: IPlayerCard;
  progress: IGameProgress | undefined;
  lastAchievement: IAchievement | undefined;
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
      />
    {:else}
      <span class={styles.avatar} aria-hidden="true"></span>
    {/if}

    <div class={styles.identity}>
      <!-- h2: the card sits directly under the dashboard's h1, and the ticker
           beside it is an h2 too. h3 here skipped a level. -->
      <h2 class={styles.name}>{player.displayName ?? player.username}</h2>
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
        <span class={styles.gameName}>{progress.gameTitle}</span>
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

  {#if lastAchievement}
    <div class={styles.lastAchievement}>
      {#if badgeUrl}
        <img class={styles.badge} src={badgeUrl} alt="" loading="lazy" />
      {/if}
      <span>{lastAchievement.title}</span>
      <span class={styles.rank}>· {rt(new Date(lastAchievement.earnedAt))}</span>
    </div>
  {:else}
    <p class={styles.empty}>{t('player_no_achievement')}</p>
  {/if}
</article>
