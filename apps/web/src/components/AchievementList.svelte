<script lang="ts">
import type { IAchievement } from '../lib/api/endpoints.ts';
import { imgFallback } from '../lib/dom/img-fallback.ts';
import { dt, rt, t } from '../lib/i18n/index.svelte.ts';
import Link from '../lib/router/Link.svelte';
import styles from './AchievementList.module.css';
import RaAchievementLink from './RaAchievementLink.svelte';
import RaProfileLink from './RaProfileLink.svelte';

interface IProps {
  achievements: IAchievement[];
  /** Groups by player then game — the shape asked for on the catch-up screen. */
  grouped?: boolean;
}

const { achievements, grouped = false }: IProps = $props();

interface IGroup {
  key: string;
  accountId: number;
  gameId: number;
  username: string;
  gameTitle: string;
  items: IAchievement[];
  points: number;
}

const EMPTY_GROUP = { accountId: 0, gameId: 0, username: '', gameTitle: '', points: 0 };

const groups = $derived.by<IGroup[]>(() => {
  if (!grouped) {
    return [{ key: 'all', items: achievements, ...EMPTY_GROUP }];
  }

  const map = new Map<string, IGroup>();
  for (const achievement of achievements) {
    // Keyed on the ids, not the display names: two tracked players can be on
    // the same title, and the header now links to one specific pair.
    const key = `${achievement.accountId}:${achievement.gameId}`;
    let group = map.get(key);
    if (!group) {
      group = {
        key,
        accountId: achievement.accountId,
        gameId: achievement.gameId,
        username: achievement.username,
        gameTitle: achievement.gameTitle,
        items: [],
        points: 0,
      };
      map.set(key, group);
    }
    group.items.push(achievement);
    group.points += achievement.points;
  }
  return [...map.values()];
});
</script>

{#each groups as group (group.key)}
  <section class={styles.group}>
    {#if grouped}
      <header class={styles.groupHeader}>
        <h2 class={styles.groupTitle}>
          <RaProfileLink username={group.username} /> ·
          <Link
            href="/player/{group.accountId}/game/{group.gameId}"
            class={styles.gameLink}
          >
            {group.gameTitle}
          </Link>
        </h2>
        <span class="{styles.groupMeta} numeric">
          {group.items.length} · +{group.points}&nbsp;pts
        </span>
      </header>
    {/if}

    <ul class={styles.list}>
      {#each group.items as achievement (achievement.id)}
        <li class={styles.item}>
          <!--
            Decorative twin of the title link: clickable with a mouse, but taken
            out of the tab order and hidden from assistive tech so the row keeps
            exactly one stop pointing at exactly one destination.
          -->
          <a
            class={styles.badgeLink}
            href="https://retroachievements.org/achievement/{achievement.achievementId}"
            target="_blank"
            rel="noopener noreferrer"
            tabindex="-1"
            aria-hidden="true"
          >
            {#if achievement.badgeName}
              <img
                class={styles.badge}
                src="https://media.retroachievements.org/Badge/{achievement.badgeName}.png"
                alt=""
                loading="lazy"
                use:imgFallback
              />
            {:else}
              <span class={styles.badge}></span>
            {/if}
          </a>

          <div class={styles.body}>
            <div class={styles.title}>
              <RaAchievementLink
                achievementId={achievement.achievementId}
                title={achievement.title}
              />
            </div>
            <div class={styles.description}>{achievement.description}</div>
            <div class={styles.meta}>
              {#if !grouped}
                <span>
                  <RaProfileLink username={achievement.username} /> ·
                  <Link
                    href="/player/{achievement.accountId}/game/{achievement.gameId}"
                    class={styles.gameLink}
                  >
                    {achievement.gameTitle}
                  </Link>
                </span>
              {/if}
              <span class="{styles.mode} {achievement.hardcore ? styles.modeHardcore : ''}">
                {t(achievement.hardcore ? 'mode_hardcore' : 'mode_softcore')}
              </span>
              <!-- Relative reads naturally, absolute stays unambiguous. -->
              <time datetime={new Date(achievement.earnedAt).toISOString()}>
                {rt(new Date(achievement.earnedAt))} · {dt(new Date(achievement.earnedAt))}
              </time>
            </div>
          </div>

          <span class="{styles.points} numeric">+{achievement.points}</span>
        </li>
      {/each}
    </ul>
  </section>
{/each}
