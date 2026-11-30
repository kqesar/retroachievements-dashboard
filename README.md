# RetroAchievements Dashboard

[![CI](https://github.com/kqesar/retroachievements-dashboard/actions/workflows/ci.yml/badge.svg)](https://github.com/kqesar/retroachievements-dashboard/actions/workflows/ci.yml)
[![Release](https://github.com/kqesar/retroachievements-dashboard/actions/workflows/release.yml/badge.svg)](https://github.com/kqesar/retroachievements-dashboard/actions/workflows/release.yml)
[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](./LICENSE)
![Node 26 LTS](https://img.shields.io/badge/node-26%20LTS-339933?logo=node.js&logoColor=white)

A self-hosted, real-time dashboard for a group of [RetroAchievements](https://retroachievements.org)
players. The server polls every tracked account on its own, pushes each unlock to open browsers
within seconds, and keeps the full history, so nothing is lost while nobody is watching.

![Dashboard with several tracked players and the live unlock feed](./docs/screenshots/dashboard.png)

## Why

It replaces a Tampermonkey userscript whose polling only lived as long as a RetroAchievements tab
stayed open, kept its state in one browser, and shared nothing between players. Moving the
polling to the server fixes all three at once.

## Features

- **Server-side polling.** Unlocks are captured whether or not anyone has the dashboard open.
- **Real time.** Unlocks reach every open dashboard over Server-Sent Events, with `Last-Event-ID`
  replay after a reconnect.
- **Catch-up.** One screen lists everything you missed since your last visit, on any device.
- **Per-game view.** A game's full achievement list with your progress, filterable by status,
  mode (softcore or hardcore), type and text, and sortable by rarity.
- **Library standing.** Your completion per console, and a live feed you can narrow to your own
  unlocks or to everyone else's.
- **Deep dormancy.** Idle accounts cost almost nothing: six months away is about 440 API calls
  instead of ~87,600.
- **Per-user credentials.** Each player enters their own RetroAchievements API key in the UI. It
  is encrypted at rest, and the server holds no shared key.
- **Small footprint.** Built for a 2 GB / 1 vCore VPS: the API is capped at 256 MB and the web
  container at 64 MB.
- **Accessible, bilingual, responsive.** WCAG AA contrast, Lighthouse 100 on performance,
  accessibility and best practices, English and French UI, and layouts checked from 375 px up.

![A new unlock arrives in real time: the player card flashes, the live feed gains an entry, and no "missed" banner appears because you watched it arrive](./docs/screenshots/live-feed.gif)

## Screenshots

| Game detail | Catch-up |
|---|---|
| ![Per-game achievement list](./docs/screenshots/game.png) | ![Catch-up screen listing missed unlocks](./docs/screenshots/catch-up.png) |

<p align="center">
  <img src="./docs/screenshots/mobile.png" alt="Dashboard on a phone" width="300">
</p>

## How it works

```mermaid
flowchart LR
    RA[RetroAchievements API]
    U[Browsers]

    subgraph vps[VPS · 2 GB / 1 vCore]
        HN[host nginx · TLS]
        subgraph stack[docker compose]
            W[web · nginx + Svelte SPA]
            A[api · Fastify + SQLite]
            V[(SQLite · WAL)]
        end
    end

    A -->|polls each account<br/>with its owner's key| RA
    A --- V
    U -->|HTTPS| HN --> W
    W -->|/api, same origin| A
    A -.->|SSE: live unlocks| U
```

A single poller walks every distinct account on a dormancy ladder: active players are polled
often, idle ones less and less, and a gap backfill recovers whatever happened in between. Each
unlock is written to an event log in SQLite and then fanned out by an in-process hub to the open
SSE streams. The same log feeds the catch-up screen. There is no Redis or broker: at this scale it
would use more memory than the whole app.

Details: [architecture](./docs/architecture.md) ·
[polling and dormancy](./docs/polling-and-dormancy.md) ·
[real time and catch-up](./docs/realtime-and-catchup.md) ·
[data model](./docs/data-model.md).

## Stack

| Layer | Choice |
|---|---|
| API | Node 26 LTS · TypeScript (native type stripping) · Fastify · `node:sqlite` (WAL) |
| Web | Svelte 5 (runes) · Vite · CSS Modules · home-grown router and i18n |
| Contract | Shared Zod schemas (`packages/contracts`) for both sides of the HTTP API |
| Real time | Server-Sent Events with `Last-Event-ID` replay |
| Packaging | Multi-stage Docker images built in CI and pushed to GHCR, never built on the VPS |

## Self-hosting

You need a Linux host with Docker and a reverse proxy that terminates TLS.

```bash
git clone https://github.com/kqesar/retroachievements-dashboard.git ra-dashboard
cd ra-dashboard
./scripts/ra-dashboard.sh install   # generates secrets/, pulls the images, starts the stack
```

Set `ADMIN_LOGIN` in `.env` (anything but `admin`), then sign in with the generated password in
`secrets/admin_password`. You will be asked to change it at first login, then to add your
RetroAchievements username and web API key (found in your RetroAchievements settings). That is
the only login: other players are followed from Settings → Tracked accounts, with no account of
their own.

[`docs/deployment.md`](./docs/deployment.md) covers the host nginx vhost (the proxy hop count it
implies, and the two ways to break SSE behind it), the update check, backups and rollback.

## Security

- Secrets reach the containers as Docker secret files, never as environment variables.
- RetroAchievements API keys are encrypted at rest. The master key lives outside the database
  and its backups.
- Argon2id passwords, rate-limited login, `SameSite=Strict` sessions and a strict CSP.
- Both containers run as non-root, on a read-only filesystem, with every capability dropped.
  Only one port is published, and only on loopback.
- CI actions are pinned by commit SHA, and images are pushed with the workflow's own short-lived
  token, so no registry credential is stored anywhere.

Threat model: [`docs/security.md`](./docs/security.md). To report a vulnerability, see
[`SECURITY.md`](./SECURITY.md).

## Development

Requires Node 26 (pinned in `.nvmrc`) and pnpm via Corepack, which Node no longer bundles:
`npm install -g corepack && corepack enable`.

```bash
pnpm install
cp .env.example .env   # development placeholders
pnpm dev               # API on :3000, web on :5173, both with hot reloading
```

By default `RA_MOCK=true` and `POLLER_ENABLED=false`, so you can work on the real-time path
against local fixtures without spending any RetroAchievements API quota. Vite proxies `/api`, so
development runs on the same origin as production.

| Command | Purpose |
|---|---|
| `pnpm dev` | API and web with hot reloading |
| `pnpm build` | Production build of both apps |
| `pnpm test` | Vitest across the workspace |
| `pnpm lint` | Biome check |
| `pnpm format` | Biome check with autofix |

More in [`docs/development.md`](./docs/development.md).

## License

[AGPL-3.0](./LICENSE). If you run a modified version for other people, you must publish your
changes.

This project is not affiliated with RetroAchievements.
