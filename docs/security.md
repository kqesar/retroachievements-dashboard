# Security

The dashboard is exposed on the public internet from a small VPS, behind an nginx reverse proxy
terminating TLS. This document states what is protected, how, and — as importantly — what is
deliberately *not* protected and why.

## Threat model

Realistic adversaries, in descending order of likelihood:

1. **Opportunistic credential stuffing** against a public login form.
2. **A leaked backup or volume snapshot** — far more common on a personal VPS than a live
   intrusion, and the reason encryption at rest earns its place.
3. **Full server compromise.** Acknowledged as unwinnable by cryptography alone (see
   [Credential encryption](#credential-encryption)); the goal there is detection and recovery.

Explicitly out of scope: a determined attacker with root on the box, and side-channel attacks
against the host.

## Authentication

**Passwords** are hashed with **Argon2id** (`@node-rs/argon2`) at the OWASP baseline —
`m=19456` (19 MiB), `t=2`, `p=1`.

Argon2id is *memory-hard*: cracking requires ~19 MiB per guess, which collapses the massive
parallelism that makes GPUs so effective against bcrypt and, far worse, against fast hashes like
SHA-256. On a 1 vCore VPS these parameters also cost the server real CPU, which is a second
reason the login route is rate-limited — the limit protects the box, not only the accounts.

The stored hash is self-describing (`$argon2id$v=19$m=19456,t=2,p=1$salt$digest`), so parameters
are read back from it at verification time. Raising the cost later is therefore non-breaking:
`needsRehash()` detects legacy parameters and the password is transparently re-hashed on the
next successful login.

> `Algorithm.Argon2id` from `@node-rs/argon2` is an ambient const enum and cannot be imported
> under `verbatimModuleSyntax`. The numeric value is inlined in `auth/password.ts`, and
> `password.spec.ts` asserts that produced hashes really begin with `$argon2id$` — a wrong
> constant fails the test rather than silently weakening hashing.

**Sessions** are server-side and revocable. The cookie carries a 256-bit random token; the
database stores only its **SHA-256**. A leaked database therefore yields nothing replayable.
Argon2 is unnecessary here: the token is already high-entropy, so there is nothing to brute-force.

| Property | Value |
|---|---|
| Cookie | `ra_session`, `HttpOnly`, `SameSite=Strict`, signed, `Secure` in production |
| Lifetime | 7 days, sliding — renewed once less than 6 days remain |
| Revocation | Individually, all-but-current, or all; cascades on user deletion |
| Cleanup | Expired rows purged hourly and on access |

`SameSite=Strict` is viable because the SPA and the API share one origin behind nginx. `Secure`
is disabled in development only, where the dev server speaks plain HTTP.

**A single login, and no sign-up.** The administrator is seeded from `ADMIN_LOGIN` /
`ADMIN_PASSWORD` on an empty database, and must replace that password before doing anything else
(see [Forced password change](#forced-password-change)). No route creates accounts, so that
administrator is the only dashboard login. Other RetroAchievements players are followed through
subscriptions (Settings → Tracked accounts) and polled with the follower's API key; they need no
login of their own. The schema leaves room for more logins (a `role` column, per-user keys and
subscriptions), but nothing in the application creates them.

**Changing a password revokes every session** and signs the caller back in with a fresh token,
set by the same response. Kicking out other sessions is the point of changing it after a
suspected compromise. Rotating the caller's own token covers the case where the cookie in use is
what leaked; keeping it would leave a stolen cookie valid across the change.

**No 2FA yet.** Account security therefore rests entirely on password quality (12 characters
minimum). The `totp_secret` column already exists, so enabling TOTP later is purely additive
with no migration.

### Forced password change

The seeded account is flagged `must_change_password`, which makes the environment value a
one-shot credential. **The API enforces this, not the browser.** While the flag is set,
`requireAuth` ([`auth/plugin.ts`](../apps/api/src/auth/plugin.ts)) answers every authenticated
route, the SSE stream included, with:

```json
403 { "code": "password_change_required", "message": "Password change required" }
```

Only the way out stays open:

| Route | Why it stays open |
|---|---|
| `GET /api/auth/me` | Tells the client it is in this state |
| `POST /api/auth/change-password` | Leaves it |
| `POST /api/auth/logout` | Requires no session at all |

**Why server-side.** A flag the UI merely displays protects nothing: whoever holds the seeded
password (it sits in `secrets/admin_password` on the server) could call the API directly, and the
"one-shot" value would stay valid forever. Placing the check inside `requireAuth` also makes it
deny-by-default: a route added later is blocked unless its config sets
`allowPendingPasswordChange: true`, which only `/me` and `/change-password` do.

The flag is read with the session on every request (the same join, no cache), so it lifts on the
very next call after the change, made with the fresh session the change issued. Submitting the
current password as the new one is refused, since it would clear the flag and leave the seeded
value valid.

The SPA mirrors the rule for usability only. The router confines the user to `/change-password`,
navigation is hidden, and neither the snapshot nor the stream is opened until the flag clears. Any
`password_change_required` the client still receives sends it to that screen. The error code is
declared in `@ra-dashboard/contracts` (`errors.ts`) because the status alone is ambiguous: a 403
from the change-password route means "wrong current password".

## Login hardening

- 5 attempts per 15 minutes per IP address (`request.ip`), counted in process, so a restart
  resets the counters. **Deliberately not per login:** a per-account lockout would let anyone
  lock the administrator out simply by failing on purpose. Limiting by IP throttles the source
  of the attempts without handing out that denial of service; the cost of each Argon2 check and
  the 12-character minimum do the rest.
- Failures are indistinguishable: the same 401 and the same message whether the account exists
  or the password is wrong.
- Unknown logins are verified against a real dummy Argon2 hash, so response time does not leak
  account existence.
- Failed attempts are logged with IP and login at `warn` level, which is fail2ban-friendly.

## Credential encryption

RetroAchievements API keys are supplied by each user through the UI and stored encrypted with
**AES-256-GCM**, keyed from `CREDENTIALS_SECRET`.

**The limit, stated plainly:** unattended polling requires the server to decrypt keys without
human involvement, so an attacker holding the server can do the same. No vault changes that, and
a KMS on the same VPS would be theatre. The objective is to make compromise expensive,
detectable and recoverable — not impossible.

What that buys, concretely:

- **A leaked backup is useless** — provided `CREDENTIALS_SECRET` is never backed up alongside
  the SQLite file. This single rule captures most of the value of encryption at rest, and costs
  nothing. Keep them in separate failure domains.
- **Secrets arrive as files** (`SESSION_SECRET_FILE`, `CREDENTIALS_SECRET_FILE` → Docker
  secrets), not environment variables, which leak through `docker inspect`,
  `/proc/<pid>/environ`, crash dumps and occasionally logs.
- **Recovery is cheap.** An RA key is read-only and regenerates in ten seconds on
  retroachievements.org. **Rotation is the real defence**, not encryption.

Keys are never returned to the browser: the UI shows a mask, a validity status, and the date of
the last check.

## Transport and headers

TLS terminates at the host nginx. The application publishes a single port bound to
`127.0.0.1`, so nothing is reachable without traversing TLS.

| Header | Value | Set by |
|---|---|---|
| `Content-Security-Policy` | `default-src 'self'`, no `unsafe-inline`; `img-src` also allows `media.retroachievements.org` (badges, game icons) and `static.retroachievements.org` (console icons) | API (helmet) + nginx for the SPA |
| `X-Frame-Options` | `DENY` | API |
| `Referrer-Policy` | `no-referrer` | API |
| `X-Content-Type-Options` | `nosniff` | API |
| `Strict-Transport-Security` | — | **Host nginx**, which owns TLS |

CSP needs no `unsafe-inline` because Vite emits hashed assets and styling goes through CSS
Modules, so nothing is inlined.

> **Not yet done:** helmet's CSP only covers API responses. The header that matters for the
> application is the one on the HTML document, which nginx serves — it must be configured in the
> web container's `nginx.conf` (step 9).

**Client address.** The API trusts exactly `TRUST_PROXY_HOPS` entries of `X-Forwarded-For` (2 in
the shipped compose: host nginx, then the web container), so `request.ip` (the key of every
rate limit, and the address in logs and the sessions list) is the address the outermost trusted
proxy saw. Trusting every entry, as `trustProxy: true` once did, let a client prepend its own and
choose its address, resetting the login limit at will. A fixed count is safe only because the API
is unreachable except through those proxies (`expose`, never `ports`). Other topologies are in
[deployment.md](deployment.md#client-address-trust_proxy_hops). The `Secure` cookie flag does not
depend on any of this: it follows `NODE_ENV`.

## Repository hygiene

The repository is designed to be publishable. Security must never depend on the code being
unread.

- `.env.example` is versioned with placeholder values; the real `.env` is git-ignored and
  `chmod 600`.
- No secret in a Dockerfile `ARG`/`ENV` — they survive in `docker history`.
- `.gitignore` covers `.env`, `data/`, `*.pem`, `*.key` and dumps.
- Third-party GitHub Actions are pinned by commit SHA; pushing to GHCR uses the workflow's
  built-in `GITHUB_TOKEN`, so no long-lived registry secret is stored anywhere.

## Input handling

Every request body is validated with zod before use, and all SQL uses bound parameters through
prepared statements. Logs redact cookies, authorization headers, and any field named
`password`, `currentPassword`, `newPassword` or `apiKey`.
