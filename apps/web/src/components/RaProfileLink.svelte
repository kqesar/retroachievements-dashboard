<script lang="ts">
/**
 * A player's name, linking to their full RetroAchievements profile.
 *
 * The rule this component encodes: a **username** always leaves for RA, whose
 * profile page is richer than anything this dashboard will show — as does an
 * **achievement name** (`RaAchievementLink`), for the same reason. A **game
 * title**, by contrast, always navigates internally, because the per-game
 * screen is the better view. Keeping the three unambiguous is why the
 * destination is never a prop.
 */
import { t } from '../lib/i18n/index.svelte.ts';
import styles from './RaProfileLink.module.css';

interface IProps {
  username: string;
  /** Display text when it differs from the username, e.g. a display name. */
  label?: string | null;
  class?: string;
}

const { username, label = null, class: className = '' }: IProps = $props();

const href = $derived(`https://retroachievements.org/user/${encodeURIComponent(username)}`);
</script>

<!--
  rel="noopener" is not cosmetic: without it the opened page can rewrite this
  tab through window.opener (reverse tabnabbing). "noreferrer" also keeps the
  dashboard's URL out of RA's referrer logs.
-->
<a
  class="{styles.link} {className}"
  {href}
  target="_blank"
  rel="noopener noreferrer"
  data-testid="ra-profile-link"
>
  {label ?? username}<span class={styles.external} aria-hidden="true">↗</span><span class="sr-only"
    >{t('opens_in_new_tab')}</span
  >
</a>
