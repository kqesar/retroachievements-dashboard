# Deployment

Target: a 2 GB / 1 vCore VPS already running nginx with Let's Encrypt.

## Images are built in CI, never on the server

A full front + back build can saturate 2 GB on its own. `release.yml` builds
both images and pushes them to GHCR; the VPS only ever pulls.

Pushing uses the workflow's built-in `GITHUB_TOKEN`, so **CI stores no
long-lived registry credential**. Third-party actions are pinned by commit SHA
rather than by a movable tag. Pulling is a separate problem — see below.

## Registry access

Both packages are **public**, so the VPS pulls anonymously and stores no
registry credential at all. They only publish what the public source already
describes, built by a public workflow.

A package linked to a repository inherits its access permissions, **but not its
visibility**
([GitHub docs](https://docs.github.com/en/packages/learn-github-packages/configuring-a-packages-access-control-and-visibility)).
A package is private when first published, and making the repository public
does not change that. Each package is switched once, by hand, under
*Package settings → Danger Zone → Change visibility*. The switch is one-way:
a public package cannot become private again.

If a pull is refused anyway:

```
Head "https://ghcr.io/v2/kqesar/ra-dashboard-api/manifests/latest": unauthorized
```

That message is ambiguous by design: GHCR answers `unauthorized` for a private
package *and* for one that does not exist, so it never confirms whether a
package is there. A successful `release.yml` run is what tells you the image
exists; the error above then means the package is still private.

### Running from a fork with private packages

A fork whose packages stay private needs a read-only credential on the machine:
a **classic** PAT with `read:packages` as its only scope, and an expiry set:

```bash
read -rs GHCR_TOKEN          # paste the token; it is not echoed
echo "$GHCR_TOKEN" | docker login ghcr.io -u <owner> --password-stdin
unset GHCR_TOKEN
chmod 600 ~/.docker/config.json
```

`read -rs` keeps the token out of `~/.bash_history`, where it would otherwise
sit in plaintext long after the install.

Know what this credential is worth: `docker login` writes it to
`~/.docker/config.json` **base64-encoded, not encrypted**. Anyone who can read
that file has the token. The scope is what bounds the damage — `read:packages`
alone grants no push and no access to source. Rotate it on expiry; a pull
failure after a rotation lapse looks exactly like the error above.

Making the fork's packages public drops the credential entirely, as here.

## First install

```bash
git clone https://github.com/kqesar/retroachievements-dashboard.git ra-dashboard && cd ra-dashboard
./scripts/ra-dashboard.sh install
```

That generates `secrets/` with fresh random values, creates `.env` from the
example and brings the stack up, waiting until both containers report healthy.
**Set `ADMIN_LOGIN` in `.env` to something that is not `admin` before signing
in** — this repository is readable, so the seeding logic is public and a
guessable login gives away half the pair.

The manual equivalent, if you would rather see each step:

```bash
mkdir -p secrets && chmod 700 secrets
openssl rand -base64 48 | tr -d '\n' > secrets/session_secret
openssl rand -base64 48 | tr -d '\n' > secrets/credentials_secret
openssl rand -base64 18 | tr -d '\n' > secrets/admin_password
chmod 600 secrets/*

cp .env.example .env      # set ADMIN_LOGIN; secrets stay in secrets/
docker compose pull
docker compose up -d
```

Sign in with `ADMIN_LOGIN` and the generated admin password. Until you replace
it, the API refuses every call except changing the password, reading the session
and signing out, so the generated value is single-use: once changed, it no
longer signs anyone in. The refusal is enforced server-side, not just in the UI;
see [Forced password change](security.md#forced-password-change). Keep
`secrets/admin_password` in place all the same: the API reads it at every boot,
but only uses it to seed an empty database.

Then enter your RetroAchievements username and API key in the onboarding screen
— the server holds no RA credentials of its own.

## Day-to-day operation

`scripts/ra-dashboard.sh` wraps the commands you actually run on the box. It
never builds anything, takes a `flock` so two cron runs cannot overlap, and
refuses to start if the Docker daemon is not answering.

| Command | What it does |
|---|---|
| `install` | First-time setup, described above |
| `status` | `compose ps`, live memory and CPU, backup count |
| `check` | Pulls images and reports whether a newer one is waiting. **Restarts nothing.** Exit code `10` means an update is available |
| `deploy` | Runs `check`, and if something is new: backs up, applies, waits for healthy, prunes dangling images |
| `auto-deploy` | Fast-forwards the checkout to `origin/main` (refuses on local changes or rewritten history), then `deploy`. Silent when there is nothing new. Meant for cron |
| `backup` | Database snapshot only |

Pulling is what `check` does — it downloads layers but leaves the running
containers alone, which is what makes it safe to schedule.

### Scheduling the check

Install it under the account that owns the checkout and belongs to the `docker`
group — not root, whose `crontab -e` would run as a user with different Docker
and filesystem access.

```cron
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

# Deploy whatever main published, within five minutes; silent unless it acts.
*/5 * * * *  /srv/ra-dashboard/scripts/ra-dashboard.sh auto-deploy >> /srv/ra-dashboard/backups/auto-deploy.log 2>&1
# Weekly backup, independent of any deploy.
15 4 * * 0  /srv/ra-dashboard/scripts/ra-dashboard.sh backup
```

No `cd` is needed: the script relocates itself to the repository root. The
`PATH` line is not decoration — cron starts with a near-empty environment and
reads no shell profile, and the script needs `docker`, `git`, `flock` and
`openssl`. Its absence is the classic "works over SSH, fails from cron".

Reproduce those conditions before trusting the entry:

```bash
env -i PATH=/usr/local/bin:/usr/bin:/bin HOME=/home/<user> \
  /srv/ra-dashboard/scripts/ra-dashboard.sh check; echo "exit=$?"
```

`check` stays silent when everything is current, so cron only writes to you when
there is something to decide. Set `RA_VERBOSE=1` if you want it to speak either
way.

**Where that output actually goes is a decision, not a given.** The silent-unless-
it-matters design assumes cron can mail you, and a stock Ubuntu VPS ships no
MTA: the message is dropped and only a delivery failure lands in
`/var/log/syslog`. Until a relay (`msmtp`), a webhook push, or a redirect to a
rotated log file is set up, treat the check as something you read by running it
yourself — a cron that reports to nobody is monitoring theatre.

`check` also runs `git fetch` to spot configuration drift, and cron offers it no
SSH agent and no way to prompt. The failure is swallowed on purpose so the image
check still works, which means drift detection degrades silently. If the
checkout authenticates interactively, that half of `check` is dead from cron.

**Applying the update is automated, and pull-based.** A push to `main` runs
Release, which runs the full CI suite first and only then publishes `latest`;
within five minutes the cron above fast-forwards the checkout and deploys it.
Nothing reaches in from GitHub: no deploy key, SSH secret or webhook exists,
which is what keeps this safe on a public repository. Pull requests from forks
cannot publish images (they never trigger Release), so only a push to `main` by
the repository owner reaches production.

The cost is the one-way door: migrations are forward-only, so a bad push is
deployed before anyone looks at it. The backup `deploy` takes first is what
makes a rollback real. To go back to deciding by hand, swap `auto-deploy` for
`check` in the crontab.

`deploy` always takes a backup before touching anything — see
[Backups](#backups) below for what that involves and its two limits.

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

### Client address: `TRUST_PROXY_HOPS`

Each proxy appends the address it received the request from to
`X-Forwarded-For`. The API takes the client to be the entry `TRUST_PROXY_HOPS`
hops back from its own socket, and that address keys every rate limit,
including the login limit (see [security.md](security.md#transport-and-headers)).
The compose file sets 2, for the chain above: host nginx, then the web
container.

The value must equal the number of proxies that append, no more, no fewer:

| Topology | `TRUST_PROXY_HOPS` |
|---|---|
| Host nginx → web container (shipped) | 2 |
| Web container exposed directly, no host proxy | 1 |
| A CDN or load balancer that appends, in front of the host nginx | 3 |

**Too high**, and the API trusts an entry the client wrote itself: anyone can
pick their own address and the login limit stops counting their attempts.
**Too low**, and every client shares a proxy's address, so one person's failed
logins lock everyone out. To change it, set it in `.env` on the server; the
commented line in `.env.example` explains why it stays inactive there.

### Two ways to break SSE

Each of these fails silently rather than loudly, which is what makes them worth
naming:

1. **`proxy_read_timeout` left at its 60 s default** cuts every stream once a
   minute. The heartbeat keeps the connection *busy*, it does not raise the
   timeout.
2. **`proxy_buffering` left on, in either nginx layer.** The stream still
   "works" — events simply arrive in clumps, or not at all. Both layers must
   disable it.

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
| `TRUST_PROXY_HOPS` | Appending proxies in front of the API, to find the client IP | compose, default 2; `.env` only for [another topology](#client-address-trust_proxy_hops) |
| `AUTO_PAUSE_DAYS` etc. | Poller tuning | `.env`, defaults are fine |
| `GAME_CATALOGUE_TTL_HOURS` | Reuse window for a stored game catalogue | `.env`, default 24 |
| `COMPLETION_REFRESH_HOURS` | Minimum gap between two library walks | `.env`, default 6 |
| `CONSOLES_REFRESH_DAYS` | Reuse window for the console reference list | `.env`, default 30 |

There is **no RA credential in the deployment**: users supply theirs through the
UI.

## Backups

`./scripts/ra-dashboard.sh backup` archives the `ra-data` volume; `deploy` runs
it first, unprompted.

SQLite is in WAL mode, so the `.sqlite` file **on its own is not a consistent
snapshot** — the `-wal` and `-shm` sidecars are part of the state. The script
stops the API for a few seconds, archives all three from the volume through a
throwaway container, and starts it again. That is the dependency-free way to get
the three files in agreement; the alternative needs a `sqlite3` binary the box
may not have. `RA_BACKUP_DIR` (default `./backups`) and `RA_BACKUP_KEEP`
(default 14) control where and how many.

Two things the script deliberately does not do:

1. **Copy the archives off the machine.** A backup sitting on the same disk as
   the database covers a bad deploy, not a dead VPS. Add an `rsync` or an
   object-storage push, and keep it out of this repository.
2. **Include the secrets.**

> **The one rule that matters.** Never back up `secrets/credentials_secret`
> alongside the database. A leaked backup is the realistic threat on a personal
> VPS — far more likely than a live intrusion — and keeping the key in a
> separate failure domain is what makes encryption at rest actually worth
> something. See [security.md](./security.md).

A backup that has never been restored is not a backup. Test it — restoring is
`docker compose down`, `docker run --rm -v <volume>:/data -v $PWD/backups:/b
alpine:3.24 tar xzf /b/<archive> -C /data`, then `docker compose up -d`.

## Rollback

Images are tagged by short commit SHA as well as `latest`:

```bash
docker compose pull ghcr.io/kqesar/ra-dashboard-api:sha-abc1234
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
