<script lang="ts">
import AppShell from '../components/AppShell.svelte';
import RaProfileLink from '../components/RaProfileLink.svelte';
import { ApiError } from '../lib/api/client.ts';
import {
  authApi,
  credentialsApi,
  type IActiveSession,
  type ICredentialsStatus,
  type ISubscription,
  subscriptionsApi,
} from '../lib/api/endpoints.ts';
import { rt, t } from '../lib/i18n/index.svelte.ts';
import { navigate } from '../lib/router/router.svelte.ts';
import {
  currentUser,
  markCredentialsMissing,
  markPasswordChanged,
} from '../lib/stores/session.svelte.ts';
import styles from './Page.module.css';

const MIN_PASSWORD_LENGTH = 12;

let currentPassword = $state('');
let newPassword = $state('');
let submitting = $state(false);
let notice = $state<{ kind: 'ok' | 'error'; text: string } | null>(null);

let sessions = $state<IActiveSession[]>([]);
let credentials = $state<ICredentialsStatus | null>(null);

async function refreshSessions(): Promise<void> {
  try {
    sessions = await authApi.sessions();
  } catch {
    sessions = [];
  }
}

let subscriptions = $state<ISubscription[]>([]);
let newUsername = $state('');
let following = $state(false);
let subscriptionError = $state<string | null>(null);

async function refreshSubscriptions(): Promise<void> {
  try {
    subscriptions = await subscriptionsApi.list();
  } catch {
    subscriptions = [];
  }
}

async function handleFollow(event: SubmitEvent): Promise<void> {
  event.preventDefault();
  if (following) return;

  following = true;
  subscriptionError = null;

  try {
    await subscriptionsApi.add(newUsername.trim());
    newUsername = '';
    await refreshSubscriptions();
  } catch (error) {
    // 404 means the username does not exist on RetroAchievements — worth
    // saying precisely, unlike a generic failure.
    subscriptionError =
      error instanceof ApiError && error.status === 404
        ? t('settings_subscriptions_unknown')
        : t('generic_error');
  } finally {
    following = false;
  }
}

async function handleUnfollow(accountId: number): Promise<void> {
  try {
    await subscriptionsApi.remove(accountId);
    await refreshSubscriptions();
  } catch {
    subscriptionError = t('generic_error');
  }
}

async function refreshCredentials(): Promise<void> {
  try {
    credentials = await credentialsApi.get();
  } catch {
    credentials = null;
  }
}

$effect(() => {
  refreshSessions();
  refreshCredentials();
  refreshSubscriptions();
});

async function handleRevokeCredentials(): Promise<void> {
  try {
    await credentialsApi.revoke();
    // The onboarding guard picks this up and sends the user back to set a key.
    markCredentialsMissing();
    await refreshCredentials();
    navigate('/onboarding', { replace: true });
  } catch {
    notice = { kind: 'error', text: t('generic_error') };
  }
}

async function handlePasswordChange(event: SubmitEvent): Promise<void> {
  event.preventDefault();
  if (submitting) return;

  if (newPassword.length < MIN_PASSWORD_LENGTH) {
    notice = {
      kind: 'error',
      text: t('settings_password_too_short', { min: MIN_PASSWORD_LENGTH }),
    };
    return;
  }

  submitting = true;
  notice = null;

  try {
    await authApi.changePassword(currentPassword, newPassword);
    markPasswordChanged();
    notice = { kind: 'ok', text: t('settings_password_changed') };
    currentPassword = '';
    newPassword = '';
    await refreshSessions();
  } catch (error) {
    const wrongPassword = error instanceof ApiError && error.status === 403;
    notice = {
      kind: 'error',
      text: wrongPassword ? t('settings_password_wrong') : t('generic_error'),
    };
  } finally {
    submitting = false;
  }
}

async function handleRevokeOthers(): Promise<void> {
  try {
    await authApi.revokeOtherSessions();
    await refreshSessions();
  } catch {
    notice = { kind: 'error', text: t('generic_error') };
  }
}

const hasOtherSessions = $derived(sessions.some((session) => !session.current));
</script>

<AppShell>
  <h1 class={styles.title}>{t('settings_title')}</h1>

  {#if currentUser()?.mustChangePassword}
    <p class="{styles.notice} {styles.noticeWarning}" role="alert">
      {t('must_change_password_notice')}
    </p>
  {/if}

  <section class={styles.section}>
    <h2 class={styles.sectionTitle}>{t('settings_password_section')}</h2>

    {#if notice}
      <p
        class="{styles.notice} {notice.kind === 'error' ? styles.noticeError : ''}"
        role={notice.kind === 'error' ? 'alert' : 'status'}
      >
        {notice.text}
      </p>
    {/if}

    <form onsubmit={handlePasswordChange}>
      <div class={styles.field}>
        <label class={styles.label} for="current-password">{t('settings_password_current')}</label>
        <input
          id="current-password"
          class={styles.input}
          type="password"
          autocomplete="current-password"
          required
          disabled={submitting}
          bind:value={currentPassword}
        />
      </div>

      <div class={styles.field}>
        <label class={styles.label} for="new-password">{t('settings_password_new')}</label>
        <input
          id="new-password"
          class={styles.input}
          type="password"
          autocomplete="new-password"
          minlength={MIN_PASSWORD_LENGTH}
          required
          disabled={submitting}
          bind:value={newPassword}
        />
      </div>

      <button class={styles.button} type="submit" disabled={submitting}>
        {t('settings_password_submit')}
      </button>
    </form>
  </section>

  <section class={styles.section}>
    <h2 class={styles.sectionTitle}>{t('settings_credentials_section')}</h2>

    {#if credentials}
      <p
        class="{styles.notice} {credentials.status === 'invalid' ? styles.noticeError : ''}"
        role={credentials.status === 'invalid' ? 'alert' : 'status'}
      >
        {t(`settings_credentials_status_${credentials.status}`)}
        {#if credentials.raUsername}
          — <strong>{credentials.raUsername}</strong> {credentials.maskedKey ?? ''}
        {/if}
        {#if credentials.checkedAt}
          · {t('settings_credentials_checked', { when: rt(new Date(credentials.checkedAt)) })}
        {/if}
      </p>

      <!--
        This screen is the one place the onboarding guard lets through
        (routes.ts), so a user sent here by the forced password change sees
        "no key registered" with no way to add one. Both non-valid states need
        the same escape hatch: missing has never had a key, invalid has one
        RetroAchievements now refuses.
      -->
      {#if credentials.status !== 'valid'}
        <button class={styles.button} type="button" onclick={() => navigate('/onboarding')}>
          {t('settings_credentials_connect')}
        </button>
      {/if}

      {#if credentials.status !== 'missing'}
        <button
          class="{styles.button} {styles.buttonDanger}"
          type="button"
          onclick={handleRevokeCredentials}
        >
          {t('settings_credentials_revoke')}
        </button>
      {/if}
    {/if}
  </section>

  <section class={styles.section}>
    <h2 class={styles.sectionTitle}>{t('settings_subscriptions_section')}</h2>

    {#if subscriptionError}
      <p class="{styles.notice} {styles.noticeError}" role="alert">{subscriptionError}</p>
    {/if}

    <ul class={styles.sessionList}>
      {#each subscriptions as subscription (subscription.accountId)}
        <li class={styles.sessionItem}>
          <span class={styles.sessionAgent}>
            <RaProfileLink
              username={subscription.username}
              label={subscription.displayName}
            />
          </span>
          {#if subscription.isPrimary}
            <span class={styles.sessionCurrent}>{t('settings_subscriptions_primary')}</span>
          {:else}
            <button
              class="{styles.button} {styles.buttonDanger}"
              style="margin-left: auto;"
              type="button"
              onclick={() => handleUnfollow(subscription.accountId)}
            >
              {t('settings_subscriptions_remove')}
            </button>
          {/if}
        </li>
      {/each}
    </ul>

    <form onsubmit={handleFollow}>
      <div class={styles.field}>
        <label class={styles.label} for="follow-username">
          {t('settings_subscriptions_add')}
        </label>
        <input
          id="follow-username"
          class={styles.input}
          type="text"
          autocomplete="off"
          spellcheck="false"
          required
          disabled={following}
          bind:value={newUsername}
        />
      </div>
      <button class={styles.button} type="submit" disabled={following}>
        {t('settings_subscriptions_add_button')}
      </button>
    </form>
  </section>

  <section class={styles.section}>
    <h2 class={styles.sectionTitle}>{t('settings_sessions_section')}</h2>

    <ul class={styles.sessionList}>
      {#each sessions as session (session.createdAt)}
        <li class={styles.sessionItem}>
          <span class={styles.sessionAgent}>
            {session.userAgent ?? t('settings_sessions_unknown_agent')}
          </span>
          <span class={styles.sessionMeta}>{session.ip}</span>
          <span class={styles.sessionMeta}>
            {t('settings_sessions_last_seen', { when: rt(new Date(session.lastSeenAt)) })}
          </span>
          {#if session.current}
            <span class={styles.sessionCurrent}>{t('settings_sessions_current')}</span>
          {/if}
        </li>
      {/each}
    </ul>

    <button
      class="{styles.button} {styles.buttonDanger}"
      type="button"
      disabled={!hasOtherSessions}
      onclick={handleRevokeOthers}
    >
      {t('settings_sessions_revoke_others')}
    </button>
  </section>
</AppShell>
