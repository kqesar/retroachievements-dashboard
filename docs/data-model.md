# Data model

SQLite in WAL mode, one file on a Docker volume. Timestamps are **INTEGER Unix
milliseconds** throughout: unambiguous across timezones and directly comparable,
which every dormancy query relies on.

## Why SQLite and not PostgreSQL

A single application instance writes, the dataset is tens of thousands of rows,
and SQLite costs **zero RAM of service** where PostgreSQL would claim 100-150 MB
out of a 2 GB budget.

The trigger that would justify migrating is precise: **more than one API
instance**, or concurrent writes from separate processes. Queries stay standard
SQL with no SQLite-specific syntax, so that migration remains cheap.

```mermaid
erDiagram
    dashboard_users ||--o{ sessions : "signs in"
    dashboard_users ||--o{ subscriptions : follows
    dashboard_users ||--o| read_markers : "last visit"
    ra_accounts ||--o{ subscriptions : "followed by"
    ra_accounts ||--o| ra_stats : "points and rank"
    ra_accounts ||--o{ achievements : unlocked
    ra_accounts ||--o{ game_progress : "per game"
    ra_accounts ||--o{ events : "emits"
    games ||--o{ game_achievements : "defines"
    ra_accounts ||--o{ account_completion : "stands in"
    consoles ||--o{ account_completion : "groups"
```

`games` and `game_achievements` deliberately have **no foreign key to any
account**: a set's titles, points and types are the same for every player. Only
the unlock state in `achievements` is per account, which is why the per-game
screen is a join of the two rather than a per-player table.

## Tables

| Table | Holds |
|---|---|
| `dashboard_users` | Login accounts, password hash, encrypted RA credentials |
| `sessions` | SHA-256 of the cookie token, expiry, IP, user agent |
| `ra_accounts` | One row per distinct RA username, **globally shared** |
| `subscriptions` | Join table; `is_primary` marks a user's own account |
| `ra_stats` | Latest points and rank per account |
| `achievements` | Full history, never purged |
| `game_progress` | `earned` / `total` per game |
| `events` | Append-only log; `id` doubles as the SSE event id |
| `read_markers` | Per-user "last seen" cursor |
| `games` | One row per game, **globally shared** |
| `game_achievements` | A game's achievement catalogue, **globally shared** |
| `consoles` | Console reference list, **globally shared** |
| `account_completion` | Per-account library standing: the award reached on each game |

## The three structural decisions

**One `ra_accounts` row per username, `COLLATE NOCASE`.** Ten people following
the same player produce one polled account, not ten. This is the foundation of
the API-quota economy.

**`UNIQUE (ra_account_id, ra_achievement_id, hardcore)`.** Makes every insert
idempotent, which is what lets polling windows overlap deliberately, lets a
backfill chunk be replayed after a crash, and removes any need for
"have I already seen this?" bookkeeping. Hardcore and softcore unlocks stay
distinct rows because they are distinct events to a player.

**The game catalogue is stored once, not per player.** Ten people tracking the
same game produce one `game_achievements` set, exactly as they produce one
`ra_accounts` row. A typical set is 30-110 rows of roughly 200 bytes, so a
library of 500 games costs single-digit megabytes — cheap next to the outbound
call it removes on every visit to a game screen.

**`read_markers` server-side, not in localStorage.** The catch-up cursor follows
the user between devices; dismissing on a laptop dismisses on a phone.

## Indexes

Created in the initial migration, each tied to an identified hot query.

| Index | Serves |
|---|---|
| `achievements(ra_account_id, earned_at DESC)` | Per-player timeline and history |
| `achievements(earned_at DESC)` | Global feed and catch-up |
| `subscriptions(ra_account_id)` | SSE fan-out: who listens to this account? |
| `ra_accounts(paused_at, poll_tier, last_polled_at)` | "Which accounts are due?" every tick |
| `events(created_at)` | Scheduled purge |
| `sessions(expires_at)` | Expired-session cleanup |
| `achievements(ra_account_id, game_id)` | "What has this account unlocked in this game?" |
| `account_completion(ra_account_id, console_id)` | Per-console tally on the library screen |

## Pragmas

| Pragma | Value | Why |
|---|---|---|
| `journal_mode` | `WAL` | The API keeps reading while the poller writes |
| `synchronous` | `NORMAL` | Trades OS-crash durability we do not need; anything lost is re-fetched |
| `cache_size` | `-8000` (8 MiB) | Bounded on purpose within the 2 GB budget |
| `foreign_keys` | `ON` | Deleting a user cascades to sessions and subscriptions |
| `busy_timeout` | `5000` | Absorbs contention between poller and requests |

WAL is checkpointed with `TRUNCATE` on shutdown, so the volume holds one
self-contained file when the container stops.

## Migrations

Ordered, append-only, tracked in `PRAGMA user_version` — no metadata table.
Never edit a shipped migration; add a new one. They run inside a transaction and
roll back on failure.

## The game catalogue is a cache, not a source of truth

`games.updated_at` dates the catalogue. Past `GAME_CATALOGUE_TTL_HOURS` (24) the
per-game route refreshes it from RetroAchievements, using the viewing user's own
key and a token from the **same bucket the poller draws from** — two independent
limiters against one quota would happily overshoot it together.

The refresh is best-effort. No key, no budget left, or an unreachable upstream
all return the stored rows with `stale: true` rather than an error: the data is
real, it is only older than the TTL promises. The player's own unlocks are never
subject to any of this — they come from `achievements`, written by the poller.

## `achievements` is not a complete history, and cannot be

The table is filled by walking time windows
(`GetAchievementsEarnedBetween`), so it can only ever hold what happened
**after** an account started being tracked. An achievement earned before that is
unreachable by any window — `planBackfill` walks forward from
`last_achievement_at`, never behind the first unlock it ever saw.

This was invisible while the dashboard only showed a live feed. It stopped being
invisible with the per-game screen, which joins this table to decide what is
locked: a real account showed *A Link to the Past* at 25/109 while
RetroAchievements reported 26, the missing one earned a year before tracking
began.

The repair is free, because the data was already in hand:
`GetGameInfoAndUserProgress` carries `DateEarned` / `DateEarnedHardcore` per
achievement, and `ingestGameUnlocks` writes those rows in whenever a catalogue
is fetched — by the poller, or on demand when someone opens the game.

Three properties make that safe:

- **Silent.** No event is emitted. These are discoveries, not unlocks; ringing
  the chime and inflating the catch-up count with year-old achievements would be
  worse than the gap.
- **Idempotent.** `ON CONFLICT DO NOTHING` against
  `UNIQUE (ra_account_id, ra_achievement_id, hardcore)`.
- **One row per unlock.** RetroAchievements sets both dates for a hardcore
  unlock; this path writes a single hardcore row, matching what the feed
  produces.

Known limit, stated plainly: the repair is **lazy**. A game nobody opens keeps
its gap. Repairing eagerly would mean one call per game in the library — four
for a small account, two thousand for a large one, which is exactly the burst
the polling budget exists to prevent. `account_completion` already carries
correct per-game *counts* for every game, so `/library` is accurate regardless;
it is the per-achievement detail that heals on visit.

## Library standing cannot be derived from what we already store

`account_completion` looks redundant next to `game_progress` — both hold
per-game counters. It is not: **"beaten" is an award RetroAchievements computes**
from a set's progression and win-condition achievements, and no ratio of
`earned / total` reproduces it. `API_GetUserCompletionProgress` is the only
source, which is what justifies a table and a periodic walk.

Two properties of `highest_award_kind` shape everything downstream:

- It is a **single highest** award, ranked mastered > completed >
  beaten-hardcore > beaten-softcore. A mastered game is therefore **not** also
  counted as beaten, and the UI has to say so — see the legend on `/library`.
- Hardcore and softcore map onto disjoint kinds (`mastered`/`completed`,
  `beaten-hardcore`/`beaten-softcore`), so the mode toggle is a column swap, not
  a filter.

The walk is the most expensive call in the application, so it is gated three
ways: never-synced accounts always run; after that it needs **both** a new
achievement since the last sync **and** `COMPLETION_REFRESH_HOURS` elapsed; and
it is capped at four pages of 500 per poll. A dormant account costs nothing.

A completed walk **replaces** the account's rows rather than upserting over
them: a game can leave the list when a set is retired, and an upsert-only sync
would keep counting it forever. A truncated walk deliberately skips that delete
and leaves `completion_synced_at` unset, so the missing tail is fetched next
time.

## Retention

`events` are purged after `EVENTS_RETENTION_DAYS` (30): the log is a delivery
mechanism. **`achievements` are never purged** — that table is the history, and
persistence is the point of the product.
