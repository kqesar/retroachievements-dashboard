# Polling and dormancy

How achievements are collected, and why the poller can stay almost silent for
months without ever losing history.

## The property everything rests on

`API_GetAchievementsEarnedBetween` accepts an **arbitrary time range**. One call
on wake-up recovers everything that happened while the poller was idle.

Spacing polls out therefore loses no achievement. It only costs *notification
latency* — and latency is worthless when nobody is watching. That single fact is
what makes hibernating this aggressively safe rather than reckless.

## The ladder

| Tier | Last activity | Interval | Calls/day |
|---|---|---|---|
| `live` | a dashboard is open on this account | 15 s | bounded by the session |
| `hot` | < 20 min | 20 s | |
| `warm` | < 3 h | 2 min | 720 |
| `cool` | < 24 h | 10 min | 144 |
| `idle` | < 7 d | 1 h | 24 |
| `dormant` | < 30 d | 6 h | 4 |
| `deep` | < 90 d | 24 h | 1 |
| `paused` | > 90 d, or manual | — | **0** |

```mermaid
stateDiagram-v2
    [*] --> cool: account first tracked
    live --> hot: dashboard closed
    hot --> warm: 20 min idle
    warm --> cool: 3 h idle
    cool --> idle: 24 h idle
    idle --> dormant: 7 d idle
    dormant --> deep: 30 d idle
    deep --> paused: 90 d idle
    paused --> live: dashboard opened
    cool --> live: dashboard opened
    idle --> live: dashboard opened
    dormant --> live: dashboard opened
    deep --> live: dashboard opened
    hot --> live: dashboard opened
    warm --> live: dashboard opened
    live --> live: achievement unlocked
```

### Wake-on-visit

Opening a dashboard promotes every account it displays to `live` and clears any
auto-pause. Polling is therefore intense exactly while someone is playing *and*
looking, and near-zero the rest of the time.

This is not an optimisation bolted on afterwards: it is what lets the ladder go
as cold as it does. A paused account is one dashboard visit away from being
fully caught up.

### What a six-month absence costs

Integrating the ladder over the spans of inactivity, then auto-pausing at 90
days: **roughly 440 calls per account**. A fixed 3-minute floor — the first
design — would have spent about **87,600**. There is a regression test on this
in `poller/tiers.spec.ts`.

Stats and game-progress lookups are skipped entirely at `dormant` and below:
when nothing has happened in weeks, only the achievement window is worth a
request.

## Backfill

Two cases that look similar and must not be conflated. Getting this wrong was a
real bug in the first draft, where a 7-day look-back cap would have silently
dropped six months of history.

| Case | Look-back | Notifications |
|---|---|---|
| **Seeding** a newly tracked account | bounded (`SEED_WINDOW_DAYS`, 30) | suppressed |
| **Filling a gap** on a known account | **unbounded**, walked in chunks | emitted |

Gaps are split into `BACKFILL_CHUNK_DAYS` windows (30 by default) and walked
until the present, with `BACKFILL_MAX_CHUNKS` as a loop guard. Six months is
about seven requests, once.

Each window deliberately starts five minutes *before* the last known
achievement. Clock skew must not open a hole, and the overlap is free because
inserts are idempotent.

## Idempotency

`achievements` carries `UNIQUE (ra_account_id, ra_achievement_id, hardcore)` and
every insert is `ON CONFLICT DO NOTHING`.

That one constraint is what makes the rest simple: overlapping windows cost
nothing, a replayed chunk cannot duplicate anything, and a crash mid-backfill is
resumed rather than repaired. Hardcore and softcore unlocks of the same
achievement stay distinct rows, because they are distinct events to a player.

## Key selection

An account followed by several people has several usable API keys.

1. The **owner's** key wins — it is their own account.
2. Otherwise, round-robin across subscribers with a valid key, so no single
   person's quota carries everyone.
3. If **every** key is rejected, the account stops being polled and its
   subscribers get a `credentials.invalid` event.

There is deliberately no system-wide fallback key. One would mask the problem
and push the cost onto an uninvolved third party. See
[security.md](./security.md).

Only an outright rejection (`401`/`403`) marks a key invalid. A network failure
or a rate-limit must never downgrade credentials — an outage would otherwise
flag every account as broken and stop the poller entirely.

## Rate limiting

RetroAchievements quotas apply per API key, which is the main reason every user
brings their own: ten people means ten budgets rather than one bottleneck. Each
key gets its own token bucket.

Two ceilings keep a single poll from becoming a burst:

- **4 games per poll** for progress lookups. Seeding an active player touches
  dozens of games; the rest are picked up on later ticks.
- **Sequential** profile and rank calls. Firing them in parallel added to the
  burst during a backfill and RetroAchievements throttled the second one, which
  surfaced as a silently missing rank.

Connections are reused through a keep-alive `undici` agent. On a single vCore,
repeated TLS handshakes cost more than the requests themselves.

## Configuration

| Variable | Role | Default |
|---|---|---|
| `POLLER_ENABLED` | Runs the background loop at all | `false` in dev |
| `RA_MOCK` | Serves fixtures instead of the real API | `true` in dev |
| `AUTO_PAUSE_DAYS` | Silence before an account stops being polled | 90 |
| `SEED_WINDOW_DAYS` | Look-back when first tracking an account | 30 |
| `BACKFILL_CHUNK_DAYS` | Size of each gap-filling window | 30 |
| `BACKFILL_MAX_CHUNKS` | Loop guard on a single backfill | 48 |
| `GAME_CATALOGUE_TTL_HOURS` | Reuse window for a stored game catalogue | 24 |
| `COMPLETION_REFRESH_HOURS` | Minimum gap between two library walks | 6 |
| `CONSOLES_REFRESH_DAYS` | Reuse window for the console reference list | 30 |

## History is polled always; snapshots only on access

One distinction governs what the poller spends:

**The achievement feed is history.** `GetAchievementsEarnedBetween` is the only
call that recovers something which would otherwise be lost — a window that
closes with nobody connected can never be re-opened. It therefore runs on every
due poll, watched or not. That *is* the catch-up promise.

**Everything else is a snapshot of current state**: game progress and the
achievement catalogue, points and rank, the per-console library standing. Not
fetching a snapshot loses nothing at all — the next fetch returns the current
truth. So none of it is paid for unless someone is actually looking, which is
what `isWatched` means: at least one open dashboard displaying that account.

Two consequences worth knowing:

- An account nobody watches costs exactly **one call per due poll**, down from
  up to seven. On a 2 GB box with a handful of tracked players, that is the
  difference between a quiet background loop and a steady quota drain.
- Because `#refreshTouchedGames` only fires when a *new* achievement lands,
  gating it would have left a dashboard opened after a quiet spell showing a
  stale gauge. So **opening a profile queues exactly one game refresh**
  (`#staleOnOpen`), spent at that account's next due poll. Re-opening within the
  poll interval re-queues it rather than firing again — a reload loop cannot
  become a request loop.

The per-game screen follows the same rule from the other side: its catalogue is
refreshed on the HTTP route, when someone opens that game, and never in the
background.

## The library walk

`API_GetUserCompletionProgress` is the only endpoint that reports whether a game
was **beaten** or **mastered** — an award RetroAchievements computes, not a
ratio the dashboard could derive (see [data-model.md](./data-model.md)). It is
also the only call that scales with a player's whole library rather than with a
time window, so it gets its own budget rules.

| Guard | Value | Why |
|---|---|---|
| Never synced | always runs | A new account has nothing to show otherwise |
| Activity gate | `last_achievement_at > completion_synced_at` | Without a new unlock the answer cannot have moved |
| Interval | `COMPLETION_REFRESH_HOURS` (6) | Bounds how often an *active* player is re-walked |
| Page ceiling | 4 pages of 500 | Same reflex as `MAX_GAMES_PER_POLL`: one poll must not become a burst |
| Watched | only while a dashboard is open | Same rule as every other snapshot — see below |

Cost in practice: a 2 000-game library is four calls every six hours **while the
player is earning achievements**, and zero calls otherwise. A truncated walk
resumes on the next poll rather than being retried immediately.

The console reference list (`API_GetConsoleIDs`) rides along: one call every
`CONSOLES_REFRESH_DAYS` (30), because a console only appears when
RetroAchievements adds a platform. It is global data, so whichever key is at
hand serves — and it is shared by every account.
