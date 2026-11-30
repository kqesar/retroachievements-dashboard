# Development

How the dev loop is built, and the non-obvious decisions behind it. For the runtime
architecture see [architecture.md](./architecture.md).

## Requirements

Node 26 LTS and pnpm. `.nvmrc` pins the Node line; pnpm comes through Corepack and the exact
version is pinned by `packageManager` in the root `package.json`. Node 25+ no longer bundles
Corepack: install it once with `npm install -g corepack && corepack enable`.

Node must be installed **on the host** even if you develop in containers: Husky's git hooks run
outside Docker.

## The loop

```bash
pnpm dev
```

Runs both apps in parallel:

| App | Port | Reload mechanism |
|---|---|---|
| web | 5173 | Vite HMR, component state preserved |
| api | 3000 | `node --watch`, full restart |

Vite proxies `/api` to the API. **This matters beyond convenience**: development therefore runs
on a single origin, exactly like production behind nginx. Cookies marked `SameSite=Strict` and
the SSE stream behave the same in both environments, which removes an entire class of
"works in dev, breaks in prod" bugs.

### Why the API restarts instead of hot-reloading

`node --watch` restarts the process on every save (~200-500 ms). This is deliberate rather than a
limitation: a state-preserving reload would leave stale SQLite handles, orphaned SSE connections
and duplicated polling timers behind. A cold restart guarantees a clean slate.

### No ts-node, no tsx

Node 26 strips TypeScript types natively, so `node --watch src/server.ts` runs `.ts` directly
with no transpiler in the loop.

Two consequences to know about:

- **Relative imports must carry the `.ts` extension** (`./config.ts`, not `./config`). Node's ESM
  resolver does not guess extensions.
- **Type stripping erases, it never transforms.** TypeScript features that emit runtime code —
  `enum`, `namespace`, parameter properties — are rejected. `erasableSyntaxOnly` is enabled in
  `apps/api/tsconfig.json` so this fails at type-check time rather than at runtime. It aligns
  with the project convention of avoiding `enum` in favour of `as const` objects anyway.

## Never spend API quota in development

The dev loop restarts the API on every keystroke-triggered save. A poller running through that
would burn RetroAchievements quota for nothing — the exact waste the dormancy ladder exists to
avoid. Two guards, both on by default in `.env.example`:

- `POLLER_ENABLED=false` — the background poller does not start.
- `RA_MOCK=true` — `MockRaClient` (`apps/api/src/ra/mock-client.ts`) replays fixtures and reveals
  a new achievement every 45 s, with zero network calls. Stats, rank, current game and library
  tallies are derived from the username, so several tracked mock players look different from
  one another; every image path in the fixtures resolves on media.retroachievements.org.

The two are independent, and the defaults are the *safe* pair, not the *useful* one:
with `POLLER_ENABLED=false` nothing is ever fetched, so the dashboard stays
empty however `RA_MOCK` is set, and a newly tracked account never populates. To
actually exercise toasts, the live ticker and the catch-up screen, run the
combination that is offline **and** active:

```dotenv
POLLER_ENABLED=true   # the poller runs
RA_MOCK=true          # ...but only ever talks to fixtures
```

Only `RA_MOCK=false` reaches retroachievements.org and spends real quota.

Everything RA-related goes through the `IRaClient` port (`apps/api/src/ra/types.ts`), which is
what makes the swap total rather than partial.

## Tooling decisions worth knowing

### TypeScript 6, not 7

TypeScript 7 is the native Go compiler. `svelte-check` supports it only through a transitional
dual install (`typescript@~6` plus `@typescript/native`) behind an experimental `--tsgo` flag.

Nothing in this project compiles with `tsc`: Vite transpiles, and Node strips types. TypeScript
is used **purely for type-checking**, which is precisely the workload where TypeScript 7's
headline benefit — compilation speed — buys us nothing. TypeScript 6 is the previous stable
major, neither deprecated nor EOL, and every tool supports it today.

Revisit when `svelte-check` ships first-class TypeScript 7 support; it is then a one-line bump.

### Home-grown i18n

Measured on the initial skeleton:

| Bundle | Raw | gzip |
|---|---|---|
| With `svelte-i18n` | 84.6 kB | 28.5 kB |
| Home-grown layer | 39.6 kB | 15.6 kB |

`svelte-i18n` cost 15.7 kB gzip — more than the entire rest of the application — and pulled in a
legacy dependency chain (`es5-ext`, `cli-color`, `memoizee`, a 2024 build of `esbuild`) for its
message-extraction CLI, which we never run.

The replacement (`apps/web/src/lib/i18n/`) leans on native `Intl`: `PluralRules` for plural
selection, `NumberFormat`, `DateTimeFormat` and `RelativeTimeFormat` for formatting. All of that
is zero bytes of bundle and correct for every locale.

Plural selection deserves a note. Messages declare `key_one` / `key_other` variants and `Intl`
picks between them. This is not equivalent to a `count === 1` check: **CLDR classifies zero as
singular in French** ("0 compte suivi") but plural in English ("0 tracked accounts"). Hand-rolled
logic gets that wrong; `Intl.PluralRules` does not. There is a regression test for it.

Migration signals — nested/gendered messages, markup inside translations, lazy-loaded language
packs per route, or a non-developer translator needing tooling — are all reasons to revisit.
Paraglide JS would be the candidate to weigh first, being similarly bundle-frugal.

## Gotchas hit while building this

**Do not name a Svelte variable `state`.** Svelte reads `$state` as a store subscription to a
variable named `state` rather than as the rune, producing a confusing
`Block-scoped variable '$state' used before its declaration`. Name it `apiStatus`, `formState`,
anything else.

**Biome only parses the `<script>` block of a `.svelte` file.** Anything used exclusively in the
markup looks unused to it, so `noUnusedImports` and `noUnusedVariables` are disabled for
`**/*.svelte` in `biome.json`. Both rules remain active everywhere else.

**`!important` in the reduced-motion block is intentional** and carries a Biome suppression. That
block has to beat every component-level animation, including ones declared later with higher
specificity, or a user who asked for reduced motion does not get it.

**pnpm build scripts are denied by default.** `allowBuilds` in `pnpm-workspace.yaml` records the
decision explicitly rather than leaving it implicit.

## Quality gate

```bash
pnpm lint                                        # Biome
pnpm test                                        # Vitest
pnpm --filter @ra-dashboard/web exec svelte-check   # markup type-checking
pnpm --filter @ra-dashboard/api exec tsc --noEmit
```

`pre-commit` runs `lint-staged` (Biome with autofix) through Husky.

Tests target logic — pure functions, mappers, stores, the poller's scheduling maths — not DOM
rendering.
