# Real time and catch-up

The promise: nothing is ever missed, whether the browser was open or not. Three
independent layers deliver it, each covering a different kind of absence.

## Why SSE rather than WebSockets

Traffic is one-directional — the server pushes, the browser never sends. SSE
gives that over plain HTTP, with **automatic reconnection and replay built into
the browser**: on reconnect it resends `Last-Event-ID` by itself, which is
exactly the mechanism the catch-up needs. A WebSocket would mean writing that
reconnect and replay logic by hand for no gain.

## The event log

`events` is append-only, and `events.id` is handed to the browser as the SSE
`id:` field. Replay is then a plain `WHERE id > ?`.

That is the whole reason the log lives in SQLite rather than in an in-memory
ring buffer: it must survive a restart, otherwise a container update would open
a hole.

```mermaid
sequenceDiagram
    participant P as Poller
    participant DB as SQLite
    participant H as SSE hub
    participant B as Browser

    P->>DB: INSERT achievement (ON CONFLICT DO NOTHING)
    Note over DB: only genuinely new rows continue
    P->>DB: INSERT event → id
    P->>H: broadcast(event)
    H->>B: id: 42 / event: achievement.unlocked

    Note over B: connection drops
    B-->>H: reconnect, Last-Event-ID: 42
    H->>DB: SELECT WHERE id > 42 AND account IN (subscriptions)
    DB-->>B: replay
```

## Fan-out is filtered twice

The hub keeps, per connection, the set of accounts its user follows, and writes
an event only to connections concerned by it. The replay query filters on
subscriptions as well.

Filtering in **both** places is deliberate: doing it only at fan-out would let a
reconnect leak another user's activity through the replay path.

Account-less events (poller status) go to everyone.

## The three layers of catch-up

### 1. The server never misses anything

The poller runs independently of any browser. Achievements are captured and
persisted whether or not anyone is connected — this is the layer that actually
makes the promise true. Connected dashboards only change the *cadence*.

On container start, the backfill closes whatever gap accumulated while it was
down.

### 2. Reconnection replay

The browser resends `Last-Event-ID` automatically. Short outages — a laptop lid,
a lost Wi-Fi connection, a deploy — are replayed with no code of ours involved.

### 3. The visible catch-up

The gap between the user's `read_markers.last_seen_event_id` and the latest
event id becomes a persistent banner: **"N achievements missed since your last
visit"**, which opens a detailed screen grouping every missed unlock by player
then by game, with badge, description, points, hardcore mode and both relative
and absolute timestamps.

The read marker is stored **server-side, not in localStorage**, so the cursor
follows the user between devices. Dismissing the catch-up on a laptop also
dismisses it on a phone.

#### An unlock you watch arrive is not missed

A live unlock received while you are actually watching — tab visible *and*
window focused, the same `isBackgrounded()` test that suppresses system banners
(see "Notifications" below) — counts as seen. The client acknowledges that event
(`POST /dashboard/catch-up/ack` with `upToEventId`) instead of incrementing
`unreadCount`, so no banner appears, and, because the marker is server-side, the
unlock does not show up as missed on your phone either. Replayed backlog is never
auto-seen: it goes through the same `isLive` gate as the chime.

The marker is a **single cursor**: moving it to event N also marks every earlier
event as seen. Auto-acknowledging is therefore only honest when nothing older is
pending, so the client does it **only when `unreadCount` is 0**. If something is
already pending, the unlock increments the count as before and the banner stays
until you open the catch-up and mark everything as seen. Without that condition, a
live unlock would silently swallow unlocks you never looked at.

On the server, `upToEventId` must name an existing event in the caller's feed
(an unknown or foreign id gets the same 404). The marker is `MAX(current, id)`:
a lower id is a no-op, and two tabs or devices racing converge on the same value
in either order. Omitting the id keeps the original "mark everything" behaviour.
Only the tab that has focus auto-acknowledges; another open tab keeps its banner
until it next loads the snapshot.

## Replayed events must not ring

A replayed backlog fires no sound and no toast — those belong to the catch-up
screen. Only events with an id greater than the one carried by the snapshot are
treated as live.

Likewise, seeding a newly tracked account emits **no events at all**. Importing
a month of somebody's history must not produce thirty "just unlocked!"
notifications.

## Avoiding the snapshot race

Cold start is two steps, and the order matters:

1. `GET /api/dashboard/snapshot` returns the current state **plus**
   `latestEventId`.
2. The stream is opened as `/api/stream?since=<latestEventId>`.

Anything that lands between the two is replayed rather than lost. Without the
`since` parameter there would be a window where an unlock disappears silently.

## Keeping the stream alive

- A comment heartbeat (`: ping`) every 25 s. Without it an idle stream is
  dropped by any intermediary long before something interesting happens.
- `retry: 3000` tells the browser how fast to come back.
- `X-Accel-Buffering: no` on the response, `proxy_buffering off` in **both**
  nginx layers. Buffering does not fail loudly — it just makes real time
  silently disappear, which is a miserable bug to chase.
- `proxy_read_timeout 1h`: the 60 s default would cut every stream once a
  minute.

## Bounded by design

- **64 simultaneous connections** maximum. An unbounded connection map is a
  memory leak on a 2 GB box.
- Events are purged after `EVENTS_RETENTION_DAYS` (30). **Achievements
  themselves are never purged** — the event log is a delivery mechanism, the
  achievement table is the history.

## One stream per tab, owned above the router

The `EventSource` is opened by **`App.svelte`**, not by a screen. It used to be
opened and closed by `Dashboard.svelte`'s lifecycle, which meant navigating
anywhere else silently killed real time — and made a live per-game view
impossible.

Ownership therefore sits above the router: `ensureDashboardLoaded()` is
idempotent, `resetDashboard()` runs on sign-out. That reset is not cosmetic —
the store is module state that outlives the component tree, so without it a
second user signing in on the same tab would briefly see the previous user's
players and feed.

## What identifies an unlock in the browser

A single unlock reaches the browser through two doors, and for a long time they
disagreed about what to call it:

| Path | Numbered by |
|---|---|
| `/dashboard/snapshot` -> `recentAchievements[].id` | `achievements.id` |
| SSE frame -> envelope `id` | `events.id` |

Both are autoincrement primary keys of *different* tables. The store folded them
into one `ITickerEntry.eventId` field and `EventTicker.svelte` keyed its list on
it — so the moment the `events` sequence walked into a value the `achievements`
sequence had already issued, Svelte hit two identical keys and **threw**
`each_key_duplicate` (it throws in production as well as in development). The
throw killed the feed's render effect and nothing else, which is why the symptom
was so confusing: the player cards kept flashing and the per-game screen kept
merging while the live feed sat frozen.

The same conflation had a second victim. `GameDetail.svelte` seeds its
announcement baseline from the largest `eventId` it can see for the game; fed
`achievements` row ids — routinely thousands, against event ids in the hundreds —
the baseline sat so high that no live unlock ever cleared it, and the
`aria-live` announcement never fired at all.

The fix is to stop borrowing either table's primary key. `lib/dashboard/unlock-key.ts`
builds the identity the database already declares —
`UNIQUE (ra_account_id, ra_achievement_id, hardcore)` — as a string:

```
unlockKey({ accountId: 1, achievementId: 2296, hardcore: true }) === '1:2296:h'
```

Three consequences, all deliberate:

- **It is identical on both paths**, so the snapshot entry and the live event for
  one unlock are recognisably the same thing. `handleUnlock` uses that to dedupe
  on insert, which also covers a reconnect replaying an overlapping window.
- **It is never a bare number**, so it cannot collide with either sequence
  however far they drift. That is asserted in `unlock-key.spec.ts`.
- **`ITickerEntry` has no `id` at all**, and `eventId` now means only "position
  in the event log", with `0` for entries that came from the snapshot. Removing
  the field is what stops the two id spaces being confused again.

`hardcore` belongs in the key because the same achievement can be earned twice,
once per mode. Those are two rows in the database and two lines in the feed.

## The per-game view updates without moving the viewport

The per-game screen (`/player/:accountId/game/:gameId`) never refetches on an
unlock. It merges `dashboard.ticker` entries matching its `(account, game)` pair
into the loaded catalogue by achievement id — the `achievement.unlocked` payload
already carries `achievementId`, `gameId`, `hardcore` and `earnedAt`.

Not moving the reader's viewport is a contract, and it is spread across four
places on purpose:

| Rule | Where it is enforced |
|---|---|
| An unlock must never reorder the list | `lib/dashboard/game-filters.ts` sorts on `displayOrder` by default, and every comparator breaks ties on it so the order is total — including when the user reverses the direction, since the tie-break sits outside the sign flip |
| A row must not change height when it unlocks | `GameDetail.module.css`: the accent border is always 3px, the meta line always renders with a `min-height` |
| Svelte must patch, not rebuild | `{#each … (achievement.achievementId)}` |
| Nothing may scroll or steal focus | the unlock is announced through a visually hidden `aria-live="polite"` region; there is no `scrollIntoView` anywhere on the screen |

The one sort that *does* reorder on an unlock is "by unlock date", which the
user has to select explicitly.

### Filters live in the address bar

`lib/dashboard/game-filters-query.ts` serialises the filter state into the query
string and back. "Missables I still have left, rarest first" is an answer worth
bookmarking and worth sending to someone, and a refresh that discarded it read as
a bug.

Two decisions worth keeping:

- **`replaceQuery`, never a push.** Filter chips adjust the view the user is
  already on; they are not destinations. Pushing would bury the previous *page*
  under one history entry per click.
- **The query string is validated, not cast.** It is text the user can edit, and
  `params.get('sort') as TSort` asserts rather than checks. Each field is wrapped
  in `z.catch`, so a mangled or truncated link degrades to the default view
  instead of throwing on a screen somebody reached by pasting a URL. Defaults are
  omitted on the way out, so an untouched screen keeps a bare path.

## Separating your unlocks from everyone else's

The feed carries every account the viewer follows, but exactly one of them is
theirs: `subscriptions.is_primary`, surfaced as `IPlayerCard.isPrimary`. That
flag is all the client needs, so the `[ All | Mine | Others ]` control in
`components/EventTicker.svelte` is **purely client-side** — no extra endpoint,
no change to the event payload.

Two decisions worth keeping:

- **The filter applies to the derived view, never to the store.** The 40-entry
  cap stays global, so the browser's memory bound is unaffected by the filter.
  The visible consequence: while other players are busy, "Mine" can look empty
  even though nothing was lost — those unlocks are simply older than the last 40
  events. `/history` is the unbounded view, and its empty state says so.
- **Ownership is never signalled by colour alone.** The accent bar is paired
  with a "you" label in the metadata (WCAG 1.4.1). The accent border is declared
  transparent on every row so switching filters cannot shift the layout.

When `isPrimary` is unknown — before the snapshot lands, or for a user who
follows other players without having linked their own account — nothing can be
claimed as "mine", so `filterByOwnership` returns the unfiltered list. Hiding
the feed in that state would read as data loss.

## Notifications: sound always, a banner only when you are elsewhere

Two separate channels fire on a live unlock, both from `handleUnlock` in
`lib/stores/dashboard.svelte.ts`:

- `playUnlockChime()` (`lib/sound.ts`) — a synthesised two-note tone, no asset
  and no request.
- `notifyUnlock()` (`lib/notifications.ts`) — a system banner carrying the badge,
  the achievement, the game and the points.

Both sit behind the **same `isLive` guard**. A stream replayed from
`Last-Event-ID` re-delivers everything missed during an outage; that backlog
belongs to the catch-up screen, and letting it through would mean a burst of
banners and chimes for things that happened hours ago.

The policy differences are the interesting part:

| Decision | Why |
|---|---|
| The banner appears **only when the tab is hidden or unfocused** | A banner announcing what you are already watching scroll past is noise. `visibilityState` alone is not enough — a visible tab in a window behind the emulator is exactly the case the banner exists for, hence the `document.hasFocus()` check too. |
| `silent: true` on every banner | The chime already fired for this unlock. Letting the OS add its own alert would make every achievement make two noises. |
| `tag` is the unlock key | A replayed or duplicated event replaces its banner rather than stacking a second identical one. |
| Permission and preference are stored separately | `Notification.permission` is the browser's answer; `ra-dashboard.notifications` is the user's. Silencing banners for an evening must not require revoking a site permission that only the browser's settings can hand back. |

The bell in the feed's header does double duty by necessity: before the browser
has been asked, the click *is* the user gesture `Notification.requestPermission()`
requires — Chrome rejects the call outside one. Once granted, it toggles the
preference instead. A `denied` permission renders the control disabled with a
title saying so, because nothing the page does can reverse that.

## Why no Redis

The hub is in-process. A single API instance is the design, and a broker would
cost more RAM than the entire application.

The accepted trade-off: **the app does not scale horizontally** — two instances
would not share the hub. If that day ever comes, the natural step is PostgreSQL
with `LISTEN/NOTIFY` rather than adding Redis, since the event log is already in
the database.
