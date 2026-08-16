# Architecture

## The one idea

**Polling is decoupled from browsers.** A single server-side poller queries each
distinct RetroAchievements account, whether or not anyone is connected.

Everything else follows from that. It is what makes real time, persistence and
catch-up possible at the same time, and it is the precise thing the Tampermonkey
userscript this replaces could not do — its polling died with the browser tab.

```mermaid
flowchart LR
    subgraph internet[Internet]
        RA[RetroAchievements API]
        U[Browser]
    end

    subgraph vps[VPS · 2 GB / 1 vCore]
        HN[host nginx<br/>TLS · Let's Encrypt]
        subgraph stack[docker compose]
            W[web container<br/>nginx + static SPA]
            A[api container<br/>Fastify + node:sqlite]
            V[(ra-data volume<br/>SQLite + WAL)]
        end
    end

    U -->|HTTPS| HN
    HN -->|127.0.0.1:8080| W
    W -->|/api proxy| A
    A --- V
    A -->|poll, per-user API key| RA
    A -->|SSE| W
```

Only one port is published, bound to `127.0.0.1`. The API container is never
reachable from outside the compose network.

## Components

| Layer | Choice | Why |
|---|---|---|
| API | Fastify 5 on Node 24 LTS | Small, fast, plugin model fits the auth/route split |
| Database | **`node:sqlite`** | No native compilation, so no python3/make/g++ in the image and no missing prebuild on a Node bump |
| Real time | SSE | One-directional traffic; reconnect and replay are native |
| Front | Svelte 5 + Vite, static | No SSR runtime to host; nginx serves files |
| Fan-out | in-process hub | A broker would cost more RAM than the whole app |

## What is deliberately absent

**No Redis, no broker, no message queue.** The SSE hub lives in the API process
and the event log lives in SQLite.

Accepted consequence, stated plainly: **the application does not scale
horizontally.** Two API instances would not share the hub. For three to ten
users on a 2 GB box that is the right trade; the alternative spends more memory
on infrastructure than on the product.

The migration path, if it is ever needed, is PostgreSQL with `LISTEN/NOTIFY`
before Redis — the event log is already a table.

**No system-wide RetroAchievements key.** Every user supplies their own through
the UI. This spreads API quota, removes a shared secret from the deployment
entirely, and means a revoked key affects only its owner. See
[security.md](./security.md).

## Request paths

| Path | Handled by | Notes |
|---|---|---|
| `/` and static assets | web nginx | Pre-compressed `.br`/`.gz`, immutable cache on hashed files |
| `/index.html` | web nginx | `no-cache`; it points at the current asset hashes |
| deep links (`/catch-up`) | web nginx | `try_files … /index.html` SPA fallback |
| `/api/*` | api container | Proxied through web nginx, same origin |
| `/api/stream` | api container | Buffering off, 1 h read timeout |

Same origin end to end is what allows `SameSite=Strict` session cookies. The
Vite dev server proxies `/api` for the same reason, so development and
production behave identically.

## Code layout

```
apps/api/src/
  config.ts        env + mounted secrets, validated with zod
  db/              connection, pragmas, migrations
  crypto/          AES-256-GCM envelope for RA keys
  auth/            argon2, sessions, guards, admin seed
  credentials/     store, validate and revoke RA credentials
  ra/              IRaClient port · HTTP + mock implementations · mappers
  poller/          tiers, backfill, key pool, token bucket, ingest, scheduler
  events/          append-only log + SSE hub
  dashboard/       read queries
  routes/          HTTP surface only, thin

apps/web/src/
  lib/api/         fetch wrapper + typed endpoints
  lib/router/      ~50-line router with guards and lazy routes
  lib/stores/      runes state fed by SSE
  lib/i18n/        home-grown, backed by native Intl
  components/      + colocated *.module.css
  routes/          one file per screen
```

Route handlers stay thin: anything with branches lives in a service
(`auth/account-service.ts`, `credentials/service.ts`) which is what the unit
tests target.

The `IRaClient` port (`ra/types.ts`) is the seam that makes `RA_MOCK=true`
total: the whole real-time path can be developed without a single outbound call.

## Resource budget

| Service | Memory | CPU | Notes |
|---|---|---|---|
| api | 256 MB | 0.75 | `--max-old-space-size=192` so V8 collects before the OOM killer |
| web | 64 MB | 0.25 | Static files only |

~320 MB total, leaving room for the OS, the host nginx and everything else on
the VPS.

Bounded on purpose, because unbounded growth is how a small box dies: the SSE
connection count, the SQLite page cache, the ticker length in the browser, the
event retention window, and the per-poll game fan-out.
