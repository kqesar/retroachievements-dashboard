<script lang="ts">
import { t } from '../lib/i18n/index.svelte.ts';
import Link from '../lib/router/Link.svelte';
import { isAuthenticated } from '../lib/stores/session.svelte.ts';
import styles from './Page.module.css';
</script>

<main style="padding: var(--sp-8) var(--sp-6); max-width: 80rem; margin: 0 auto;">
  <h1 class={styles.title}>{t('not_found_title')}</h1>
  {#if isAuthenticated()}
    <Link href="/" class={styles.button}>{t('not_found_back')}</Link>
  {:else}
    <Link href="/login" class={styles.button}>{t('login_submit')}</Link>
  {/if}
</main>
