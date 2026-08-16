# Remaining work

The application runs end to end against the live RetroAchievements API, with
199 passing tests, a clean lint/type-check pass, and complete documentation in
[`docs/`](./docs).

What follows is what is **not** done, honestly separated into what remains
blocked, what is still unverified, and what was deliberately deferred.

---

## 1. Still blocked

### Push to GitHub

`gh` is now authenticated, but the initial commit has **not** been pushed —
deliberately held back pending review.

```bash
git push -u origin main
```

---

## 2. Never verified — written, plausible, untested

Nothing outstanding. Both former entries here (responsive layout and the live
RetroAchievements integration) are now verified — see §6.

---

## 3. Known rough edges

### Rank can be briefly null after a large backfill

Normal and self-healing: the rank call is skipped when the token bucket is
drained by a big backfill, and it fills in on the next poll. Only worth
revisiting if it persists across several polls.

### `listMissedAchievements` correlates through JSON

`apps/api/src/dashboard/queries.ts` matches achievements to events via
`json_extract` on the event payload. It is covered by integration tests and
demonstrably works, so the `achievement_id` column floated earlier is **not**
needed. The correlation now matches on `hardcore` as well as the achievement id,
which fixes the double-listing of an achievement unlocked in both modes.

Remaining trade-off: the query depends on the payload's shape. If a future
change stops writing `achievementId` or `hardcore` into the event payload, the
catch-up list silently empties. `apps/api/src/routes/dashboard.spec.ts` is what
stands between that and production.

### No "importing history" signal in the UI

`BACKFILL_MAX_CHUNKS` walking is spread across ticks, so a very old account
takes several minutes to import fully. This is intended, but the dashboard shows
a partially-filled card with no indication that more is coming — a new user
reasonably reads it as data loss. The pieces to surface it already exist
(`ra_accounts.seeded_at` is null until the seed completes); it needs a decision
about where the signal belongs before it is built.

---

## 4. Deliberately deferred

| Item | Why it was deferred | Trigger to revisit |
|---|---|---|
| **TOTP two-factor** | Chosen against for the first version | The `totp_secret` column already exists; enabling it is purely additive, with no migration. Recommended given the app is internet-facing. |
| **Dozzle** (log viewer, ~15-20 MB) | `docker logs` is enough at this scale | The first time reading logs over SSH becomes tiresome |
| **Grafana / Loki** | 250-400 MB, 15-20 % of the VPS for ten users | Only if the app grows well past its current scope |
| **PostgreSQL instead of SQLite** | Single instance, zero RAM of service | More than one API instance, or concurrent writers |
| **SvelteKit instead of the home-grown router** | 5 routes, guards and lazy loading fit in ~50 lines | Nested routes, typed params, or route-bound data loading |
| **Axios instead of `fetch`** | The API surface is small, SSE carries the live data | Token refresh, systematic retry/backoff, or upload progress |

---

## 5. First deployment

Full procedure in [`docs/deployment.md`](./docs/deployment.md).

The three things that silently break SSE are now **verified working** in the
container stack (see §6), but they apply again at the *host* nginx layer, which
is not part of this repo:

1. `proxy_read_timeout` left at its 60 s default cuts every stream once a minute.
2. `proxy_buffering` left on in **either** nginx layer makes real time vanish
   without any error.
3. `X-Forwarded-Proto` not forwarded breaks `Secure` cookie logic and per-IP
   rate limiting.

After deploying, the decisive check is to leave a dashboard tab open for **more
than a minute**.

One operational note: the first `release.yml` run creates the GHCR packages as
**private**. Either make them public, or keep a `docker login ghcr.io` on the VPS.

---

## 6. Verified since the initial commit

Recorded here so nobody re-investigates what is already settled.

- **Both Docker images build and run.** The feared `pnpm deploy` rework was
  unnecessary: pnpm's symlinked `node_modules` survives the stage copy intact,
  and Argon2's prebuilt musl binary loads (a real login returns 200 in-container).
- **Three real defects were found and fixed by actually running the stack:**
  - the root `prepare: husky` script broke every image build under
    `--prod`/filtered installs → both Dockerfiles now use `--ignore-scripts`;
  - `tmpfs: /var/lib/nginx` in compose shadowed the `modules` symlink, so the
    brotli module could never load → mount removed, and `load_module` now uses
    an absolute path that no mount can shadow;
  - **no security header reached the HTML document.** nginx drops inherited
    `add_header` directives in any block declaring its own, and the SPA
    fallback lands in `location = /index.html`, which sets `Cache-Control`. The
    CSP, `X-Frame-Options`, `nosniff` and `Referrer-Policy` were silently
    absent on every page load. Now factored into `security-headers.conf` and
    re-included per location.
- **SSE verified end to end through nginx**: the `retry:` preamble arrives
  unbuffered, heartbeats flow at 25 s, and the stream survives past 60 s.
- **Lighthouse (desktop, authenticated dashboard): performance 100,
  accessibility 100, best-practices 100.** Fixed along the way: a contrast
  failure affecting all three surfaces (`--c-text-dim` was #6b7889, failing at
  4.33/3.97/3.64), a skipped heading level, and `role="log"` on the `<ul>`
  orphaning every `<li>`.
  SEO reads 66 **by design** — the only failing audit is `is-crawlable`, because
  the app now sends `noindex` and a `Disallow: /` robots.txt. A private
  dashboard should not be in a search index; do not "fix" this score.
- **Integration tests exist.** `apps/api/src/routes/*.spec.ts` drive real HTTP
  routes through `app.inject()`, and the SSE suite talks to a real socket
  (`inject` cannot observe a stream that never ends), covering live delivery,
  `Last-Event-ID` replay, `?since=` replay and cross-user isolation. This
  required extracting `buildApp()` into `apps/api/src/app.ts`; `server.ts` is
  now composition only.
- **The catch-up screen was exercised with real unread state**, which had only
  ever been seen empty.
- **The live RetroAchievements integration works.** Real credentials validate
  against retroachievements.org (`status: valid`), and tracking a real account
  seeded 29 achievements, stats (points, RetroPoints, rank) and 4 game-progress
  rows through `HttpRaClient` — the path every prior test had mocked.
- **Responsive layout verified** with Playwright driving Brave at 8 widths
  (375, 414, 639, 641, 768, 899, 901, 1280) across 4 routes: **zero** horizontal
  overflow and zero touch targets under 24 px in all 32 combinations. Both
  breakpoints behave as documented — the ticker sits beside the grid at 1280 and
  stacks below it at 375.
- **The "current game" fix was confirmed against live data**, which is the
  clearest possible evidence: the account's progress rows listed three
  meta-sets (*Achievement of the Week 2019 - Evergreen*, *Bounty Hunters
  Villains*, *RA Roulette 2023*) ahead of the real game. The old code displayed
  the first of those; the card now names *The Legend of Zelda: A Link to the
  Past*, which the account's owner confirmed is what they were actually playing.

---

## 7. Housekeeping

- The leftover `~/package.json` on the development machine does **not** contain
  what this file previously claimed. It has no `devEngines` block at all — it
  reads `{"dependencies": {"async": "^3.2.3", "yarn": "^1.22.17"}}` alongside a
  `~/package-lock.json` and a `~/node_modules/async`, i.e. the residue of a
  stray `npm install` run in the home directory. So the Corepack-rejects-a-range
  problem described earlier is not real. The files are still worth removing (an
  npm lockfile and a `yarn` dependency in `$HOME` are nothing but a trap for
  future tooling), but that is the user's call, not a repository concern.
- `~/.config/retroachievements.env` holds a real API key and is mode `644`.
  `chmod 600` it.
- The test subscription to `Scott` added while validating the multi-player view
  can be removed from Settings.
