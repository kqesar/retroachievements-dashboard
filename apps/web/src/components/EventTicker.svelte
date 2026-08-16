<script lang="ts">
import { rt, t } from '../lib/i18n/index.svelte.ts';
import { isMuted, setMuted } from '../lib/sound.ts';
import { dashboard } from '../lib/stores/dashboard.svelte.ts';
import styles from './EventTicker.module.css';

let muted = $state(isMuted());

function toggleMute(): void {
  muted = !muted;
  setMuted(muted);
}

const stateKey = $derived(
  dashboard.connection === 'live'
    ? 'ticker_live'
    : dashboard.connection === 'reconnecting'
      ? 'ticker_reconnecting'
      : 'ticker_connecting',
);
</script>

<section class={styles.panel} aria-labelledby="ticker-title">
  <header class={styles.header}>
    <h2 class={styles.title} id="ticker-title">{t('ticker_title')}</h2>

    <span class={styles.state}>
      <span
        class="{styles.dot} {dashboard.connection === 'live' ? styles.dotLive : ''} {dashboard.connection ===
        'reconnecting'
          ? styles.dotReconnecting
          : ''}"
        aria-hidden="true"
      ></span>
      {t(stateKey)}
    </span>

    <button
      class={styles.mute}
      type="button"
      onclick={toggleMute}
      aria-pressed={muted}
      title={t(muted ? 'ticker_unmute' : 'ticker_mute')}
    >
      {muted ? '🔇' : '🔊'}
    </button>
  </header>

  {#if dashboard.ticker.length === 0}
    <p class={styles.empty}>{t('ticker_empty')}</p>
  {:else}
    <!--
      role="log" + polite: new unlocks are announced without stealing focus.
      It sits on a wrapper rather than on the <ul>, because an explicit role
      replaces the element's implicit one: applying it to the list turned every
      <li> into an orphaned list item with no list parent.
    -->
    <div role="log" aria-live="polite" aria-relevant="additions">
      <ul class={styles.list}>
        {#each dashboard.ticker as entry (entry.eventId)}
          <li class={styles.entry}>
            {#if entry.badgeName}
              <img
                class={styles.badge}
                src="https://media.retroachievements.org/Badge/{entry.badgeName}.png"
                alt=""
                loading="lazy"
              />
            {:else}
              <span class={styles.badge} aria-hidden="true"></span>
            {/if}

            <div class={styles.body}>
              <div class={styles.entryTitle}>{entry.title}</div>
              <div class={styles.entryMeta}>
                {entry.username} · {entry.gameTitle} · {rt(new Date(entry.earnedAt))}
              </div>
            </div>

            <span class="{styles.points} numeric">+{entry.points}</span>
          </li>
        {/each}
      </ul>
    </div>
  {/if}
</section>
