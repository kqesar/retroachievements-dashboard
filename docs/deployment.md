# Deployment

Target: a 2 GB / 1 vCore VPS already running nginx with Let's Encrypt.

## Images are built in CI, never on the server

A full front + back build can saturate 2 GB on its own. `release.yml` builds
both images and pushes them to GHCR; the VPS only ever pulls.

GHCR authentication uses the workflow's built-in `GITHUB_TOKEN`, so **no
long-lived registry credential is stored anywhere**. Third-party actions are
pinned by commit SHA rather than by a movable tag.

## First install

```bash
git clone <repo> ra-dashboard && cd ra-dashboard

mkdir -p secrets && chmod 700 secrets
openssl rand -base64 48 | tr -d '\n' > secrets/session_secret
openssl rand -base64 48 | tr -d '\n' > secrets/credentials_secret
openssl rand -base64 18 | tr -d '\n' > secrets/admin_password
chmod 600 secrets/*

cp .env.example .env      # set ADMIN_LOGIN; secrets stay in secrets/
docker compose pull
docker compose up -d
```

Sign in with `ADMIN_LOGIN` and the generated admin password. A password change
is forced on first login, so that value is single-use. Then enter your
RetroAchievements username and API key in the onboarding screen — the server
holds no RA credentials of its own.

Updating later is `docker compose pull && docker compose up -d`.

## Host nginx

The stack publishes a single port on `127.0.0.1:8080`, so nothing is reachable
without traversing your TLS.

```nginx
server {
    listen 443 ssl http2;
    server_name ra.example.com;

    # HSTS belongs here, at the TLS terminator — the app does not set it.
    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;

    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_http_version 1.1;
        proxy_set_header Host              $host;
        proxy_set_header X-Real-IP         $remote_addr;
        proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    location /api/stream {
        proxy_pass http://127.0.0.1:8080;
        proxy_http_version 1.1;
        proxy_set_header Host              $host;
        proxy_set_header X-Real-IP         $remote_addr;
        proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;

        proxy_buffering    off;
        proxy_cache        off;
        proxy_read_timeout 1h;
    }
}
```

### Three ways to break SSE

Each of these fails silently rather than loudly, which is what makes them worth
naming:

1. **`proxy_read_timeout` left at its 60 s default** cuts every stream once a
   minute. The heartbeat keeps the connection *busy*, it does not raise the
   timeout.
2. **`proxy_buffering` left on, in either nginx layer.** The stream still
   "works" — events simply arrive in clumps, or not at all. Both layers must
   disable it.
3. **`X-Forwarded-Proto` not forwarded.** Fastify then believes the request is
   plain HTTP, and the `Secure` session cookie logic and per-IP rate limiting
   reason about the proxy instead of the client.

## Environment

Values live outside the repository. `.env.example` is versioned with
placeholders only.

| Variable | Role | Where the value lives |
|---|---|---|
| `ADMIN_LOGIN` | Bootstrap admin username | `.env` on the server |
| `ADMIN_PASSWORD_FILE` | Path to the seeded password | Docker secret |
| `SESSION_SECRET_FILE` | Cookie signing key | Docker secret |
| `CREDENTIALS_SECRET_FILE` | Master key for RA credential encryption | Docker secret |
| `LOG_LEVEL` | pino level | `.env` |
| `AUTO_PAUSE_DAYS` etc. | Poller tuning | `.env`, defaults are fine |

There is **no RA credential in the deployment**: users supply theirs through the
UI.

## Backups

The volume `ra-data` holds `dashboard.sqlite`. Back it up with the database
quiesced, or use `sqlite3 .backup`.

> **The one rule that matters.** Never back up `secrets/credentials_secret`
> alongside the database. A leaked backup is the realistic threat on a personal
> VPS — far more likely than a live intrusion — and keeping the key in a
> separate failure domain is what makes encryption at rest actually worth
> something. See [security.md](./security.md).

A backup that has never been restored is not a backup. Test it.

## Rollback

Images are tagged by short commit SHA as well as `latest`:

```bash
docker compose pull ghcr.io/<owner>/ra-dashboard-api:sha-abc1234
# pin the tag in docker-compose.yml, then
docker compose up -d
```

Migrations are forward-only and tracked in SQLite's `user_version`. Rolling back
to an image older than an applied migration is not supported — restore the
database from backup in that case.

## Server hardening

Worth checking if it is not already in place: SSH by key only, no direct root
login, a default-closed firewall, and no service port published beyond the
reverse proxy. The compose file already runs both containers non-root with a
read-only filesystem and all capabilities dropped.

## Verifying a deploy

```bash
docker compose ps                      # both healthy
curl -s localhost:8080/api/health      # {"status":"ok",...}
docker stats --no-stream               # api < 256 MB, web < 64 MB
```

Then, from a browser: sign in, confirm the dashboard loads, and leave the tab
open for **more than a minute** — that is the check that catches a
`proxy_read_timeout` mistake, which nothing else surfaces.
