<script lang="ts">
import AppShell from '../components/AppShell.svelte';
import PasswordChangeForm from '../components/PasswordChangeForm.svelte';
import { t } from '../lib/i18n/index.svelte.ts';
import styles from './Page.module.css';

/*
 * Where the router confines a user whose password must change. Deliberately
 * loads nothing else: the API refuses every other call until the change is
 * made, and once it is, the router guard moves the user on by itself.
 */
</script>

<AppShell>
  <h1 class={styles.title}>{t('change_password_title')}</h1>

  <section class={styles.section}>
    <p class="{styles.notice} {styles.noticeWarning}" role="alert">
      {t('must_change_password_notice')}
    </p>

    <PasswordChangeForm />
  </section>
</AppShell>
