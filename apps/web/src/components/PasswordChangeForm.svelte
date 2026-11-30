<script lang="ts">
import { ApiError } from '../lib/api/client.ts';
import { authApi } from '../lib/api/endpoints.ts';
import { t } from '../lib/i18n/index.svelte.ts';
import { markPasswordChanged } from '../lib/stores/session.svelte.ts';
// Shared by Settings and the forced-change screen, which both style forms with
// the page sheet; a copy here would drift from it.
import styles from '../routes/Page.module.css';

const MIN_PASSWORD_LENGTH = 12;

const { onchanged }: { onchanged?: () => void } = $props();

let currentPassword = $state('');
let newPassword = $state('');
let submitting = $state(false);
let notice = $state<{ kind: 'ok' | 'error'; text: string } | null>(null);

async function handleSubmit(event: SubmitEvent): Promise<void> {
  event.preventDefault();
  if (submitting) return;

  if (newPassword.length < MIN_PASSWORD_LENGTH) {
    notice = {
      kind: 'error',
      text: t('settings_password_too_short', { min: MIN_PASSWORD_LENGTH }),
    };
    return;
  }
  // The server refuses it too; checking here names the problem instead of
  // surfacing a generic error.
  if (newPassword === currentPassword) {
    notice = { kind: 'error', text: t('settings_password_same') };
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
    onchanged?.();
  } catch (error) {
    // This route is exempt from the forced-change refusal, so a 403 here can
    // only mean a wrong current password.
    const wrongPassword = error instanceof ApiError && error.status === 403;
    notice = {
      kind: 'error',
      text: wrongPassword ? t('settings_password_wrong') : t('generic_error'),
    };
  } finally {
    submitting = false;
  }
}
</script>

{#if notice}
  <p
    class="{styles.notice} {notice.kind === 'error' ? styles.noticeError : ''}"
    role={notice.kind === 'error' ? 'alert' : 'status'}
  >
    {notice.text}
  </p>
{/if}

<form onsubmit={handleSubmit}>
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
