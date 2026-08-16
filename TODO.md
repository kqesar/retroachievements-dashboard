# Remaining work

State at the initial commit: the application runs end to end against the live
RetroAchievements API, with 164 passing unit tests, a clean lint/type-check
pass, and complete documentation in [`docs/`](./docs).

What follows is what is **not** done, honestly separated into what was never
executed, what was never verified, and what was deliberately deferred.

---

## 1. Blocked on tooling — never executed

### Docker images

The Dockerfiles, both compose files and the CI workflows are written but have
**never been built or run**. The Docker daemon was stopped on the development
machine and the user was not in the `docker` group.

```bash
sudo systemctl enable --now docker
sudo usermod -aG docker "$USER"   # log out and back in for the group to apply
```

Then validate both images actually build and start:

```bash
docker build -f apps/api/Dockerfile -t ra-dashboard-api:test .
docker build -f apps/web/Dockerfile -t ra-dashboard-web:test .
```

Things most likely to need a fix on first build, in rough order of probability:

- **`pnpm install --filter … --prod` layout in `apps/api/Dockerfile`.** pnpm's
  symlinked `node_modules` in a workspace does not always survive being copied
  between stages. If the API cannot resolve its dependencies at runtime, switch
  that stage to `pnpm deploy --filter @ra-dashboard/api --prod /out` and copy
  `/out` instead.
- **`nginx-mod-http-brotli` module path** in `apps/web/nginx.conf`. The
  `load_module` line assumes `modules/ngx_http_brotli_static_module.so`; confirm
  with `apk info -L nginx-mod-http-brotli`.
- **nginx running as a non-root user** with a read-only root filesystem. If it
  refuses to start, the missing writable path will be named in the error.

### Push to GitHub

The `origin` remote is configured but the initial commit was never pushed: no
SSH key, no `gh` CLI and no credential helper were available.

```bash
# Either
gh auth login && git push -u origin main

# or SSH
ssh-keygen -t ed25519 -C yoann.fievez@gmail.com
# add ~/.ssh/id_ed25519.pub to GitHub, then
git remote set-url origin git@github.com:kqesar/retroachievements-dashboard.git
git push -u origin main
```

---

## 2. Never verified — written, plausible, untested

These are the honest gaps. Each is small, but none should be assumed working.

### The catch-up screen with real unread items

The screen renders and its query is written, but it was **only ever seen
empty**. Seeding a newly tracked account deliberately suppresses events, so no
unread state could be produced during development.

To exercise it properly: track an account, wait for the seed to finish, then
unlock an achievement (or insert an `achievement.unlocked` event by hand) and
reload without acknowledging.

Worth reviewing at the same time: `listMissedAchievements` in
`apps/api/src/dashboard/queries.ts` correlates achievements to events through
`json_extract(e.payload_json, '$.achievementId')`. It works, but it is indirect
and unverified against real data. If it proves fragile, storing
`achievement_id` as a real column on `events` would be the cleaner fix.

### Responsive layout

Breakpoints are written (the ticker moves below the grid under 900 px, the
header wraps under 640 px) but the app was **only ever viewed at desktop
width**. Check 375 px and 768 px.

### Accessibility

ARIA roles, focus styles, labels and `prefers-reduced-motion` are all in place
by construction, but no audit tool was ever run. Run axe or Lighthouse and fix
what it finds.

### Lighthouse

Never run. The project standard asks for an excellent score before a front-end
feature is considered done.

```bash
pnpm --filter @ra-dashboard/web build
pnpm --filter @ra-dashboard/web preview
# then Lighthouse against the preview URL
```

### Integration tests

Coverage is unit-level only: pure logic, mappers, the dormancy ladder, backfill
planning, key selection, ingest, crypto, sessions. There is **no test that
drives an HTTP route**, and none that exercises the SSE stream.

The highest-value additions would be a login → `/api/dashboard/snapshot` →
`/api/stream` sequence using `app.inject()`, and a reconnect-with-`Last-Event-ID`
replay assertion.

---

## 3. Known rough edges

### The "current game" on a player card is often wrong

The card shows the most recently *updated* `game_progress` row, which in
practice is frequently a meta-game — "Achievement of the Week 2019 - Evergreen"
appeared during testing rather than the game actually being played.

Better heuristic: pick the game of the player's most recent achievement, not the
most recently written progress row. Roughly a ten-line change in
`Dashboard.svelte`'s `progressByAccount` derivation.

### Rank can be briefly null after a large backfill

Seeing this is normal and self-healing: the rank call is skipped when the token
bucket is drained by a big backfill, and it fills in on the next poll. Only
worth revisiting if it persists across several polls.

### Poller cadence during a long backfill

`BACKFILL_MAX_CHUNKS` walking is spread across ticks, so a very old account
takes several minutes to fully import. Intended, but undocumented in the UI —
the dashboard gives no "importing history" signal.

---

## 4. Deliberately deferred

Discussed and consciously postponed, not forgotten.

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

Full procedure in [`docs/deployment.md`](./docs/deployment.md). The three things
that silently break SSE, and that no test will catch for you:

1. `proxy_read_timeout` left at its 60 s default cuts every stream once a minute.
2. `proxy_buffering` left on in **either** nginx layer makes real time vanish
   without any error.
3. `X-Forwarded-Proto` not forwarded breaks `Secure` cookie logic and per-IP
   rate limiting.

After deploying, the decisive check is simply to leave a dashboard tab open for
**more than a minute**.

One operational note: the first `release.yml` run creates the GHCR packages as
**private**. Either make them public, or keep a `docker login ghcr.io` on the
VPS.

---

## 6. Housekeeping

- A leftover `~/package.json` on the development machine declares
  `devEngines.packageManager: pnpm@^11.22.0`, which Corepack rejects because it
  is a range rather than an exact version. It breaks `pnpm` in any directory
  under `$HOME` that has no closer `package.json`. Unrelated to this repository,
  but worth deleting.
- The test subscription to `Scott` added while validating the multi-player view
  can be removed from Settings.
