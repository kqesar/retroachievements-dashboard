<script lang="ts">
import type { Snippet } from 'svelte';
import { t } from '../lib/i18n/index.svelte.ts';
import Link from '../lib/router/Link.svelte';
import { navigate } from '../lib/router/router.svelte.ts';
import { currentUser, logout, mustChangePassword } from '../lib/stores/session.svelte.ts';
import styles from './AppShell.module.css';

const { children }: { children: Snippet } = $props();

async function handleLogout(): Promise<void> {
  await logout();
  navigate('/login', { replace: true });
}
</script>

<div class={styles.shell}>
  <header class={styles.header}>
    <!-- While a password change is pending every destination is refused by the
         API, so links would only bounce back here. Sign-out stays. -->
    {#if mustChangePassword()}
      <span class={styles.brand}>{t('app_name')}</span>
    {:else}
      <Link href="/" class={styles.brand}>{t('app_name')}</Link>

      <nav class={styles.nav} aria-label={t('nav_dashboard')}>
        <Link href="/" class={styles.navLink}>{t('nav_dashboard')}</Link>
        <Link href="/catch-up" class={styles.navLink}>{t('nav_catch_up')}</Link>
        <Link href="/library" class={styles.navLink}>{t('nav_library')}</Link>
        <Link href="/history" class={styles.navLink}>{t('nav_history')}</Link>
        <Link href="/settings" class={styles.navLink}>{t('nav_settings')}</Link>
      </nav>
    {/if}

    <span class={styles.spacer}></span>
    <span class={styles.identity}>{currentUser()?.login}</span>
    <button class={styles.logout} type="button" onclick={handleLogout}>{t('nav_logout')}</button>
  </header>

  <main class={styles.main}>
    {@render children()}
  </main>
</div>
