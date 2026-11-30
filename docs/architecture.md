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
| API | Fastify 5 on Node 26 LTS | Small, fast, plugin model fits the auth/route split |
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
| `/api/games/:id` | api container | Read-through cache; hits SQLite, falls back to RetroAchievements |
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
  dashboard/       read queries, including the per-game catalogue join
  routes/          HTTP surface only, thin

apps/web/src/
  lib/api/         fetch wrapper + typed endpoints
  lib/router/      ~50-line router with guards and lazy routes
  lib/stores/      runes state fed by SSE, owned by App.svelte
  lib/i18n/        home-grown, backed by native Intl
  components/      + colocated *.module.css
  routes/          one file per screen

packages/contracts/src/
  *.ts             one zod schema set per domain; every type is z.infer'd
```

## The HTTP contract is one shared package

`@ra-dashboard/contracts` holds every request and response shape as a Zod
schema. Both apps depend on it, and each derives its types from those schemas —
never the other way round.

It exists because the two sides used to declare the same payloads
independently. `POST /auth/login` built its response by hand and omitted
`raKeyStatus`; the front declared that field as required, TypeScript saw
nothing (its types are erased before the code ever runs), and the onboarding
guard silently compared `undefined` against `'missing'` and stood down. The
symptom was a screen that behaved correctly only after a reload.

Each side is covered by a different mechanism, and both are needed:

| Side | Mechanism | Fails at |
|---|---|---|
| API | Handlers annotate their return type from the schema | `tsc --noEmit`, in CI |
| Web | `request()` runs `safeParse` on the response | Runtime, as a `ContractError` |

The API deliberately does **not** validate its own responses at runtime. The
type checker already proves their shape at build time, so a per-request
`parse` would spend CPU we do not have (see [Resource budget](#resource-budget))
to re-establish something no longer in doubt. Validation belongs where the data
is genuinely untrusted: request bodies, query strings, and — on the client —
anything that arrives over the network.

**The schemas are written against `zod/mini`.** They are compiled into the
browser bundle, and the classic builder API keeps every method reachable from
every schema, so nothing can be tree-shaken away. Measured on the web entry
chunk, gzipped:

| | gzip | vs. no validation |
|---|---|---|
| No validation | 25.0 kB | — |
| `zod` | 43.1 kB | +18.0 kB |
| `zod/mini` | 30.7 kB | +5.7 kB |

The cost of validating every response is therefore ~5.7 kB, not ~18. The price
is a more verbose declaration style — constraints are standalone functions
(`z.minLength(1)`) and wrappers apply outside-in (`z.nullable(x)`). The API is
free to keep using the classic import for its own server-only schemas
(`config.ts`); only what crosses into the bundle has to be mini.

**Consumed as TypeScript source, with no build step.** Node 26 strips the types
when the API imports it, Vite compiles it into the bundle for the web app. This
works because pnpm symlinks the package and its real path sits outside
`node_modules`, which is the only reason Node agrees to strip it at all. Two
consequences worth knowing before touching it:

- The package must stay within erasable syntax — no enums, no namespaces with
  runtime code. `erasableSyntaxOnly` in its `tsconfig.json` enforces this.
- Both Dockerfiles install with `--filter '<app>...'`. Drop the trailing `...`
  and pnpm selects the app alone, leaving the package without its own
  `node_modules` — an image that builds cleanly and dies on first import.

Route handlers stay thin: anything with branches lives in a service
(`auth/account-service.ts`, `credentials/service.ts`) which is what the unit
tests target.

The `IRaClient` port (`ra/types.ts`) is the seam that makes `RA_MOCK=true`
total: the whole real-time path can be developed without a single outbound call.

## The game catalogue is cached, not fetched per view

The per-game screen needs a game's **whole** achievement list, locked entries
included — something the dashboard never stored, since `achievements` only ever
held unlocks.

Rather than proxy RetroAchievements on every page view, the catalogue is
persisted in `games` / `game_achievements` and served from SQLite. The data
costs no extra outbound call: the poller already fetches
`GetGameInfoAndUserProgress` whenever a tracked account unlocks something, and
used to keep two counters out of it and discard the rest.

Consequences worth stating:

- A game nobody has touched recently has no catalogue. The route fetches it once
  on demand, with the viewer's own key, and persists it — so the next visitor,
  for any tracked player, pays nothing.
- Nothing about a game is fetched in the background: the poller only refreshes
  game data while a dashboard is open, and the route only on a page view. See
  [polling-and-dormancy.md](./polling-and-dormancy.md) for the rule that
  separates history (always polled) from snapshots (fetched on access).
- That on-demand call draws from the **poller's** token bucket
  (`Poller.tryConsumeBudget`). A second limiter on the same per-key quota would
  let the two overshoot it together.
- When the refresh cannot run, the stored rows are returned with `stale: true`.
  A slightly old list beats an error page, provided the UI can say which it is.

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
