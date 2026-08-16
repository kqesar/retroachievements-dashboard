<script lang="ts">
import { ApiError } from '../lib/api/client.ts';
import { t } from '../lib/i18n/index.svelte.ts';
import { navigate, nextTarget } from '../lib/router/router.svelte.ts';
import { login } from '../lib/stores/session.svelte.ts';
import styles from './Login.module.css';

let loginName = $state('');
let password = $state('');
let submitting = $state(false);
let errorKey = $state<
  'login_error_credentials' | 'login_error_rate_limited' | 'login_error_generic' | null
>(null);

async function handleSubmit(event: SubmitEvent): Promise<void> {
  event.preventDefault();
  if (submitting) return;

  submitting = true;
  errorKey = null;

  try {
    await login(loginName, password);
    navigate(nextTarget('/'), { replace: true });
  } catch (error) {
    // Deliberately never distinguishes "unknown login" from "wrong password".
    if (error instanceof ApiError && error.status === 401) errorKey = 'login_error_credentials';
    else if (error instanceof ApiError && error.status === 429)
      errorKey = 'login_error_rate_limited';
    else errorKey = 'login_error_generic';
    password = '';
  } finally {
    submitting = false;
  }
}
</script>

<main class={styles.shell}>
  <div class={styles.card}>
    <div class={styles.brand}>
      <h1 class={styles.title}>{t('app_name')}</h1>
      <p class={styles.tagline}>{t('app_tagline')}</p>
    </div>

    {#if errorKey}
      <p class={styles.error} role="alert">{t(errorKey)}</p>
    {/if}

    <form onsubmit={handleSubmit}>
      <div class={styles.field}>
        <label class={styles.label} for="login">{t('login_field_login')}</label>
        <input
          id="login"
          class={styles.input}
          type="text"
          name="username"
          autocomplete="username"
          required
          disabled={submitting}
          bind:value={loginName}
        />
      </div>

      <div class={styles.field}>
        <label class={styles.label} for="password">{t('login_field_password')}</label>
        <input
          id="password"
          class={styles.input}
          type="password"
          name="password"
          autocomplete="current-password"
          required
          disabled={submitting}
          bind:value={password}
        />
      </div>

      <button class={styles.submit} type="submit" disabled={submitting}>
        {submitting ? t('login_submitting') : t('login_submit')}
      </button>
    </form>
  </div>
</main>
