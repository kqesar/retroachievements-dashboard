<script lang="ts">
import AppShell from '../components/AppShell.svelte';
import {
  dashboardApi,
  type IAccountStanding,
  type IConsoleStanding,
  type ISubscription,
  subscriptionsApi,
} from '../lib/api/endpoints.ts';
import { imgFallback } from '../lib/dom/img-fallback.ts';
import { dt, n, t } from '../lib/i18n/index.svelte.ts';
import { dashboard } from '../lib/stores/dashboard.svelte.ts';
import styles from './Library.module.css';
import pageStyles from './Page.module.css';

type TMode = 'hardcore' | 'softcore';

let accounts = $state<ISubscription[]>([]);
let selected = $state<number | null>(null);
let mode = $state<TMode>('hardcore');
let standing = $state<IAccountStanding | null>(null);
let loading = $state(true);
let failed = $state(false);

$effect(() => {
  subscriptionsApi
    .list()
    .then((list) => {
      accounts = list;
      // Default to the viewer's own account: it is the one they came to see.
      selected ??= list.find((entry) => entry.isPrimary)?.accountId ?? list[0]?.accountId ?? null;
    })
    .catch(() => {
      accounts = [];
      failed = true;
      loading = false;
    });
});

$effect(() => {
  const accountId = selected;
  if (accountId === null) return;

  let cancelled = false;
  loading = true;
  failed = false;

  dashboardApi
    .completion(accountId)
    .then((result) => {
      if (cancelled) return;
      standing = result;
      loading = false;
    })
    .catch(() => {
      if (cancelled) return;
      failed = true;
      loading = false;
    });

  return () => {
    cancelled = true;
  };
});

/**
 * The two modes read disjoint award kinds.
 *
 * `highest_award_kind` is a single *highest* value, so hardcore mastery is
 * `mastered` while softcore completion is `completed` — a game is never in both
 * columns. The legend below says so on screen.
 */
function figures(row: IConsoleStanding, current: TMode) {
  return current === 'hardcore'
    ? {
        mastered: row.masteredHardcore,
        beaten: row.beatenHardcore,
        inProgress: row.inProgressHardcore,
      }
    : {
        mastered: row.masteredSoftcore,
        beaten: row.beatenSoftcore,
        inProgress: row.inProgressSoftcore,
      };
}

const rows = $derived(standing?.rows ?? []);

const totals = $derived.by(() => {
  let mastered = 0;
  let beaten = 0;
  let inProgress = 0;
  let games = 0;

  for (const row of rows) {
    const f = figures(row, mode);
    mastered += f.mastered;
    beaten += f.beaten;
    inProgress += f.inProgress;
    games += row.games;
  }
  return { mastered, beaten, inProgress, games };
});

const MODES: TMode[] = ['hardcore', 'softcore'];
const selectedAccount = $derived(accounts.find((entry) => entry.accountId === selected) ?? null);
</script>

<AppShell>
  <h1 class={pageStyles.title}>{t('library_title')}</h1>

  <div class={styles.controls}>
    <div class={styles.group}>
      <label class={styles.groupLabel} for="library-account">{t('library_player')}</label>
      <select
        id="library-account"
        class={styles.select}
        value={selected ?? ''}
        onchange={(event) => (selected = Number(event.currentTarget.value))}
      >
        {#each accounts as account (account.accountId)}
          <option value={account.accountId}>{account.displayName ?? account.username}</option>
        {/each}
      </select>
    </div>

    <div class={styles.group} role="group" aria-label={t('library_mode')}>
      <span class={styles.groupLabel}>{t('library_mode')}</span>
      <div class={styles.chips}>
        {#each MODES as option (option)}
          <button
            class="{styles.chip} {mode === option ? styles.chipActive : ''}"
            type="button"
            aria-pressed={mode === option}
            onclick={() => (mode = option)}
          >
            {t(`mode_${option}`)}
          </button>
        {/each}
      </div>
    </div>
  </div>

  {#if loading}
    <p class={styles.empty}>{t('dashboard_loading')}</p>
  {:else if failed}
    <p class={styles.empty} role="alert">{t('generic_error')}</p>
  {:else if standing?.syncedAt === null}
    <!-- Never walked yet: a different answer from "this player owns nothing",
         and the one a new account actually sees. -->
    <p class={styles.notice} role="status">{t('library_not_synced')}</p>
  {:else if rows.length === 0}
    <p class={styles.empty}>{t('library_empty')}</p>
  {:else}
    <div class={styles.tableWrap}>
      <table class={styles.table}>
        <caption class="sr-only">
          {t('library_caption', { player: selectedAccount?.username ?? '' })}
        </caption>
        <thead>
          <tr>
            <th scope="col" style="text-align: left">{t('library_console')}</th>
            <th scope="col">{t('library_mastered')}</th>
            <th scope="col">{t('library_beaten')}</th>
            <th scope="col">{t('library_in_progress')}</th>
            <th scope="col">{t('library_games')}</th>
          </tr>
        </thead>
        <tbody>
          {#each rows as row (row.consoleId)}
            {@const f = figures(row, mode)}
            <tr>
              <th scope="row" style="text-align: left; font-weight: 400">
                <span class={styles.console}>
                  {#if row.iconUrl}
                    <img class={styles.consoleIcon} src={row.iconUrl} alt="" loading="lazy" use:imgFallback />
                  {/if}
                  {row.consoleName}
                </span>
              </th>
              <td class="{styles.numericCell} numeric {f.mastered === 0 ? styles.zero : ''}">
                {n(f.mastered)}
              </td>
              <td class="numeric {f.beaten === 0 ? styles.zero : ''}">{n(f.beaten)}</td>
              <td class="numeric {f.inProgress === 0 ? styles.zero : ''}">{n(f.inProgress)}</td>
              <td class="numeric">{n(row.games)}</td>
            </tr>
          {/each}
        </tbody>
        <tfoot>
          <tr class={styles.totals}>
            <th scope="row" style="text-align: left">{t('library_total')}</th>
            <td class="numeric">{n(totals.mastered)}</td>
            <td class="numeric">{n(totals.beaten)}</td>
            <td class="numeric">{n(totals.inProgress)}</td>
            <td class="numeric">{n(totals.games)}</td>
          </tr>
        </tfoot>
      </table>
    </div>

    <div class={styles.legend}>
      <dl>
        <dt>{t('library_mastered')}</dt>
        <dd>{t(`library_legend_mastered_${mode}`)}</dd>
        <dt>{t('library_beaten')}</dt>
        <dd>{t(`library_legend_beaten_${mode}`)}</dd>
        <dt>{t('library_in_progress')}</dt>
        <dd>{t(`library_legend_progress_${mode}`)}</dd>
      </dl>
      <!-- Without this sentence the beaten column reads as broken to anyone
           who has mastered a lot of games. -->
      <p class={styles.caveat}>{t('library_legend_exclusive')}</p>
      {#if standing?.syncedAt}
        <p class={styles.caveat}>
          {t('library_synced', { when: dt(new Date(standing.syncedAt)) })}
        </p>
      {/if}
    </div>
  {/if}
</AppShell>
