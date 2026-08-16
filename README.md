# RetroAchievements Dashboard

A self-hosted dashboard that tracks several RetroAchievements accounts **server-side**, pushes
unlocks to open browsers in real time over SSE, and keeps a persistent history so nothing is lost
while nobody is watching.

It replaces a Tampermonkey userscript whose polling only lived as long as a RetroAchievements tab
stayed open, storing state per-browser and sharing nothing between players.

## What it does

- **Server-side polling** — decoupled from browsers, so achievements are captured whether or not
  anyone is connected.
- **Real time** — unlocks reach every open dashboard within seconds via Server-Sent Events.
- **Catch-up** — a detailed screen listing everything missed since your last visit, on any device.
- **Deep dormancy** — accounts idle for months cost almost nothing; a six-month absence is about
  440 API calls instead of ~87,600.
- **Per-user credentials** — everyone supplies their own RetroAchievements username and API key
  through the UI. No server-side key file, no shared secret.

## Stack

| Layer | Choice |
|---|---|
| API | Node 24 LTS · TypeScript · Fastify · SQLite (WAL) |
| Web | Svelte 5 (runes) · Vite · CSS Modules · home-grown router and i18n |
| Real time | SSE with `Last-Event-ID` replay |
| Packaging | Docker, multi-stage, built in CI — never on the target VPS |

Target deployment is a **2 GB / 1 vCore VPS** behind an existing nginx reverse proxy. That
envelope drives most of the architectural trade-offs; see [`docs/`](./docs).

## Quick start

Requires Node 24 and pnpm (via Corepack). `.nvmrc` pins the Node line.

```bash
pnpm install
cp .env.example .env          # then fill in the secrets
pnpm dev                      # API on :3000, web on :5173
```

`pnpm dev` runs both with hot reloading. Vite proxies `/api` to the API, so development runs on
the same origin as production — `SameSite=Strict` cookies and SSE behave identically in both.

By default `POLLER_ENABLED=false` and `RA_MOCK=true`, so the real-time path can be developed
against fixtures without spending any RetroAchievements API quota.

## Commands

| Command | Purpose |
|---|---|
| `pnpm dev` | API and web with hot reloading |
| `pnpm build` | Production build of both apps |
| `pnpm test` | Vitest across the workspace |
| `pnpm lint` | Biome check |
| `pnpm format` | Biome check with autofix |

## Documentation

See [`docs/`](./docs) for architecture, the data model, the real-time and catch-up mechanics,
the polling dormancy ladder, security, and deployment.
