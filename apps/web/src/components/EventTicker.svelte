<script lang="ts">
import {
  filterByOwnership,
  readTickerFilter,
  TICKER_FILTERS,
  type TTickerFilter,
  writeTickerFilter,
} from '../lib/dashboard/ticker-filter.ts';
import { imgFallback } from '../lib/dom/img-fallback.ts';
import { rt, t } from '../lib/i18n/index.svelte.ts';
import {
  isNotificationsEnabled,
  notificationState,
  requestNotifications,
  setNotificationsEnabled,
  type TNotificationState,
} from '../lib/notifications.ts';
import Link from '../lib/router/Link.svelte';
import { isMuted, setMuted } from '../lib/sound.ts';
import { dashboard } from '../lib/stores/dashboard.svelte.ts';
import styles from './EventTicker.module.css';
import RaAchievementLink from './RaAchievementLink.svelte';
import RaProfileLink from './RaProfileLink.svelte';

let muted = $state(isMuted());
let filter = $state<TTickerFilter>(readTickerFilter());
let permission = $state<TNotificationState>(notificationState());
let notifying = $state(isNotificationsEnabled());

function toggleMute(): void {
  muted = !muted;
  setMuted(muted);
}

/**
 * The bell has to do two different jobs behind one control.
 *
 * Before the browser has been asked, clicking *is* the user gesture the
 * permission prompt requires — `Notification.requestPermission()` is rejected
 * outside one. Once granted, clicking toggles our own preference instead, so
 * silencing banners for an evening does not mean revoking a site permission
 * that only the browser's settings can hand back.
 */
async function toggleNotifications(): Promise<void> {
  if (permission === 'default') {
    permission = await requestNotifications();
    notifying = permission === 'granted';
    return;
  }

  if (permission !== 'granted') return;
  notifying = !notifying;
  setNotificationsEnabled(notifying);
}

const bellKey = $derived(
  permission === 'denied'
    ? 'ticker_notify_blocked'
    : permission === 'default'
      ? 'ticker_notify_enable'
      : notifying
        ? 'ticker_notify_off'
        : 'ticker_notify_on',
);

function selectFilter(next: TTickerFilter): void {
  filter = next;
  writeTickerFilter(next);
}

const stateKey = $derived(
  dashboard.connection === 'live'
    ? 'ticker_live'
    : dashboard.connection === 'reconnecting'
      ? 'ticker_reconnecting'
      : 'ticker_connecting',
);

/** The viewer's own RA account, or null while the snapshot is still loading. */
const primaryAccountId = $derived(
  dashboard.players.find((player) => player.isPrimary)?.accountId ?? null,
);

/*
 * Filtering happens on the derived view, never on the store: MAX_TICKER_ENTRIES
 * stays a global cap so the memory bound is unchanged. The visible consequence
 * is that "Mine" can look empty while other players are busy — the unlocks are
 * simply older than the last 40 events, and /history is where they live.
 */
const visible = $derived(filterByOwnership(dashboard.ticker, filter, primaryAccountId));

const emptyKey = $derived(
  filter === 'mine'
    ? 'ticker_empty_mine'
    : filter === 'others'
      ? 'ticker_empty_others'
      : 'ticker_empty',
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
      <span class="sr-only">{t(muted ? 'ticker_unmute' : 'ticker_mute')}</span>
    </button>

    {#if permission !== 'unsupported'}
      <button
        class={styles.mute}
        type="button"
        onclick={toggleNotifications}
        aria-pressed={permission === 'granted' && notifying}
        disabled={permission === 'denied'}
        title={t(bellKey)}
      >
        {permission === 'granted' && notifying ? '🔔' : '🔕'}
        <span class="sr-only">{t(bellKey)}</span>
      </button>
    {/if}
  </header>

  <!--
    Buttons with aria-pressed rather than a radiogroup: these act on the view
    immediately, they do not stage a value to be submitted.
  -->
  <div class={styles.filters} role="group" aria-label={t('ticker_filter_label')}>
    {#each TICKER_FILTERS as option (option)}
      <button
        class="{styles.filter} {filter === option ? styles.filterActive : ''}"
        type="button"
        aria-pressed={filter === option}
        onclick={() => selectFilter(option)}
      >
        {t(`ticker_filter_${option}`)}
      </button>
    {/each}
  </div>

  {#if visible.length === 0}
    <p class={styles.empty}>{t(emptyKey)}</p>
  {:else}
    <!--
      role="log" + polite: new unlocks are announced without stealing focus.
      It sits on a wrapper rather than on the <ul>, because an explicit role
      replaces the element's implicit one: applying it to the list turned every
      <li> into an orphaned list item with no list parent.
    -->
    <div role="log" aria-live="polite" aria-relevant="additions">
      <ul class={styles.list}>
        <!--
          Keyed on the unlock's own identity, not on a row id: the snapshot and
          the stream number the same unlock from two unrelated sequences, and
          keying on either one eventually hands Svelte a duplicate key — which
          it throws on, killing the feed. See lib/dashboard/unlock-key.ts.
        -->
        {#each visible as entry (entry.key)}
          {@const isMine = entry.accountId === primaryAccountId}
          <li class="{styles.entry} {isMine ? styles.entryMine : ''}">
            <!--
              Decorative twin of the title link: clickable with a mouse, but
              taken out of the tab order and hidden from assistive tech so the
              row keeps exactly one stop pointing at exactly one destination.
            -->
            <a
              class={styles.badgeLink}
              href="https://retroachievements.org/achievement/{entry.achievementId}"
              target="_blank"
              rel="noopener noreferrer"
              tabindex="-1"
              aria-hidden="true"
            >
              {#if entry.badgeName}
                <img
                  class={styles.badge}
                  src="https://media.retroachievements.org/Badge/{entry.badgeName}.png"
                  alt=""
                  loading="lazy"
                  use:imgFallback
                />
              {:else}
                <span class={styles.badge}></span>
              {/if}
            </a>

            <div class={styles.body}>
              <div class={styles.entryTitle}>
                <RaAchievementLink achievementId={entry.achievementId} title={entry.title} />
              </div>
              <div class={styles.entryMeta}>
                <!-- Repeating your own name back at you is noise; everyone
                     else's name is the link to their RA profile. -->
                {#if isMine}
                  <span class={styles.you}>{t('ticker_you')}</span>
                {:else}
                  <RaProfileLink username={entry.username} />
                {/if}
                ·
                <Link href="/player/{entry.accountId}/game/{entry.gameId}" class={styles.gameLink}>
                  {entry.gameTitle}
                </Link>
                · {rt(new Date(entry.earnedAt))}
              </div>
            </div>

            <span class="{styles.points} numeric">+{entry.points}</span>
          </li>
        {/each}
      </ul>
    </div>
  {/if}
</section>
