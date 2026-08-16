<script lang="ts">
import { ApiError } from '../lib/api/client.ts';
import { credentialsApi } from '../lib/api/endpoints.ts';
import { t } from '../lib/i18n/index.svelte.ts';
import { navigate } from '../lib/router/router.svelte.ts';
import { markCredentialsValid } from '../lib/stores/session.svelte.ts';
import styles from './Login.module.css';

let raUsername = $state('');
let apiKey = $state('');
let submitting = $state(false);
let errorKey = $state<
  'onboarding_error_rejected' | 'onboarding_error_unreachable' | 'generic_error' | null
>(null);

async function handleSubmit(event: SubmitEvent): Promise<void> {
  event.preventDefault();
  if (submitting) return;

  submitting = true;
  errorKey = null;

  try {
    await credentialsApi.set(raUsername.trim(), apiKey.trim());
    markCredentialsValid();
    navigate('/', { replace: true });
  } catch (error) {
    if (error instanceof ApiError && error.status === 400) errorKey = 'onboarding_error_rejected';
    else if (error instanceof ApiError && error.status === 503)
      errorKey = 'onboarding_error_unreachable';
    else errorKey = 'generic_error';
  } finally {
    submitting = false;
  }
}
</script>

<main class={styles.shell}>
  <div class={styles.card}>
    <div class={styles.brand}>
      <h1 class={styles.title}>{t('onboarding_title')}</h1>
      <p class={styles.tagline}>{t('onboarding_intro')}</p>
    </div>

    {#if errorKey}
      <p class={styles.error} role="alert">{t(errorKey)}</p>
    {/if}

    <form onsubmit={handleSubmit}>
      <div class={styles.field}>
        <label class={styles.label} for="ra-username">{t('onboarding_field_username')}</label>
        <input
          id="ra-username"
          class={styles.input}
          type="text"
          autocomplete="off"
          spellcheck="false"
          required
          disabled={submitting}
          bind:value={raUsername}
        />
      </div>

      <div class={styles.field}>
        <label class={styles.label} for="ra-key">{t('onboarding_field_key')}</label>
        <input
          id="ra-key"
          class={styles.input}
          type="password"
          autocomplete="off"
          required
          disabled={submitting}
          aria-describedby="ra-key-hint"
          bind:value={apiKey}
        />
        <small id="ra-key-hint" class={styles.tagline}>{t('onboarding_key_hint')}</small>
      </div>

      <button class={styles.submit} type="submit" disabled={submitting}>
        {submitting ? t('onboarding_submitting') : t('onboarding_submit')}
      </button>
    </form>
  </div>
</main>
