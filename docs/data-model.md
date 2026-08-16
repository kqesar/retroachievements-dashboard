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
```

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

## The three structural decisions

**One `ra_accounts` row per username, `COLLATE NOCASE`.** Ten people following
the same player produce one polled account, not ten. This is the foundation of
the API-quota economy.

**`UNIQUE (ra_account_id, ra_achievement_id, hardcore)`.** Makes every insert
idempotent, which is what lets polling windows overlap deliberately, lets a
backfill chunk be replayed after a crash, and removes any need for
"have I already seen this?" bookkeeping. Hardcore and softcore unlocks stay
distinct rows because they are distinct events to a player.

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

## Retention

`events` are purged after `EVENTS_RETENTION_DAYS` (30): the log is a delivery
mechanism. **`achievements` are never purged** — that table is the history, and
persistence is the point of the product.
