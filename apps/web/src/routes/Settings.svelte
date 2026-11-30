<script lang="ts">
import AppShell from '../components/AppShell.svelte';
import PasswordChangeForm from '../components/PasswordChangeForm.svelte';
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
import { markCredentialsMissing } from '../lib/stores/session.svelte.ts';
import styles from './Page.module.css';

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

    <PasswordChangeForm onchanged={refreshSessions} />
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
        The onboarding guard lets this screen through (routes.ts), so a user
        can land here with no key registered and no other way to add one. Both
        non-valid states need the same escape hatch: missing has never had a
        key, invalid has one RetroAchievements now refuses.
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
