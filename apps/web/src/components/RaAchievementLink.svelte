<script lang="ts">
/**
 * An achievement's name, linking to its page on RetroAchievements.
 *
 * Same rule as `RaProfileLink`, extended: a **username** and an **achievement**
 * always leave for RA, because neither has a page in this dashboard and RA's is
 * richer than anything we would build (the unlock distribution, the comment
 * thread, the code notes). A **game title**, by contrast, always navigates
 * internally, because the per-game screen *is* the better view. Keeping the
 * three unambiguous is why the destination is never a prop.
 */
import { t } from '../lib/i18n/index.svelte.ts';
import styles from './RaAchievementLink.module.css';

interface IProps {
  achievementId: number;
  title: string;
  class?: string;
}

const { achievementId, title, class: className = '' }: IProps = $props();

const href = $derived(`https://retroachievements.org/achievement/${achievementId}`);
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
  data-testid="ra-achievement-link"
>
  {title}<span class={styles.external} aria-hidden="true">↗</span><span class="sr-only"
    >{t('opens_in_new_tab')}</span
  >
</a>
