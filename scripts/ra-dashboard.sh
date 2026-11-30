#!/usr/bin/env bash
#
# Operate the stack on the VPS: install it, see its state, find out whether a
# new image is waiting, and apply it.
#
# Nothing here builds anything — images come from CI (see docs/deployment.md).
# Run it from the directory holding docker-compose.yml.
#
#   ./scripts/ra-dashboard.sh install    first-time setup (generates secrets)
#   ./scripts/ra-dashboard.sh status     what is running, and how healthy
#   ./scripts/ra-dashboard.sh check      is a newer image available? (read-only)
#   ./scripts/ra-dashboard.sh deploy     back up, then apply the newer image
#   ./scripts/ra-dashboard.sh auto-deploy  fast-forward the checkout, then deploy (cron)
#   ./scripts/ra-dashboard.sh backup     database snapshot, nothing else
#
set -euo pipefail

SERVICES=(api web)
# The only paths this machine actually uses. Everything else in the repository —
# application source, tests, docs — is already baked into the images.
DEPLOY_PATHS=(docker-compose.yml .env.example scripts/)
BACKUP_DIR="${RA_BACKUP_DIR:-./backups}"
BACKUP_KEEP="${RA_BACKUP_KEEP:-14}"
HEALTH_TIMEOUT="${RA_HEALTH_TIMEOUT:-90}"

# Absolute, so auto-deploy can re-run the freshly pulled copy after the cd below.
SELF="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/$(basename "${BASH_SOURCE[0]}")"
cd "$(dirname "$SELF")/.."

say() { printf '%s\n' "$*"; }
die() { printf 'error: %s\n' "$*" >&2; exit 1; }

[ -f docker-compose.yml ] || die 'docker-compose.yml not found; run this from the deployment directory'
command -v docker >/dev/null || die 'docker is not installed'
# The CLI existing says nothing about the daemon answering. Failing here beats
# every subcommand emitting the same raw socket error from a cron job.
docker info >/dev/null 2>&1 || die 'the docker daemon is not reachable (is it running? are you in the docker group?)'

# ---------------------------------------------------------------------------

# True when the running container was started from an image that is no longer
# the one the tag points at — i.e. a pull brought something newer.
service_is_outdated() {
  local service=$1 container running_image tagged_ref tagged_image
  container=$(docker compose ps -q "$service" 2>/dev/null || true)
  [ -n "$container" ] || return 0   # not running at all counts as outdated

  running_image=$(docker inspect -f '{{.Image}}' "$container")
  tagged_ref=$(docker inspect -f '{{.Config.Image}}' "$container")
  tagged_image=$(docker image inspect -f '{{.Id}}' "$tagged_ref" 2>/dev/null || echo '')

  [ -n "$tagged_image" ] && [ "$running_image" != "$tagged_image" ]
}

# Resolves the data volume from the container itself rather than guessing at the
# Compose project prefix, which depends on the directory name.
data_volume() {
  local container
  container=$(docker compose ps -q api 2>/dev/null || true)
  [ -n "$container" ] || return 1
  docker inspect -f '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Name}}{{end}}{{end}}' "$container"
}

# Prints the upstream ref this checkout tracks, or nothing when the directory is
# not a git clone — deploying from a plain copy of the three files is a
# perfectly valid setup, and must not error here.
upstream_ref() {
  git rev-parse --is-inside-work-tree >/dev/null 2>&1 || return 1
  git rev-parse --abbrev-ref --symbolic-full-name '@{u}' 2>/dev/null
}

# True when docker-compose.yml, .env.example or scripts/ differ from upstream.
#
# Images and deployment description move independently: `docker compose pull`
# updates the application, and nothing updates *how* it is run. A compose file
# left behind means a new image starting without the env vars, limits or log
# rotation it now expects — a failure that looks like an application bug.
config_is_behind() {
  local upstream
  upstream=$(upstream_ref) || return 1
  git fetch --quiet origin 2>/dev/null || return 1
  ! git diff --quiet HEAD "$upstream" -- "${DEPLOY_PATHS[@]}" 2>/dev/null
}

report_config_drift() {
  local upstream
  upstream=$(upstream_ref) || return 0
  say ''
  say 'the deployment description changed upstream:'
  git diff --stat HEAD "$upstream" -- "${DEPLOY_PATHS[@]}" | sed 's/^/  /'
  say '  apply it with: git pull'
}

# GHCR answers "unauthorized" both for a private package and for one that does
# not exist, so a pull against a private image fails with an error that reads
# like a typo in the image name. Name the likely cause instead.
compose_pull() {
  local status=0
  docker compose pull "$@" || status=$?
  [ "$status" -eq 0 ] && return 0

  say ''
  say 'the registry refused the pull.'
  say 'the published images are public, so this usually means the image name in'
  say 'docker-compose.yml points at a package that is private (a fork) or was'
  say 'never built (check the Release workflow run).'
  say ''
  say 'a private package needs a read-only credential on this machine:'
  say '  1. create a classic PAT scoped to read:packages only:'
  say '     https://github.com/settings/tokens/new?scopes=read:packages'
  say '  2. on this machine:'
  say '       read -rs GHCR_TOKEN'
  say '       echo "$GHCR_TOKEN" | docker login ghcr.io -u <owner> --password-stdin'
  say '       unset GHCR_TOKEN'
  say '  3. re-run this command'
  say ''
  say 'details: docs/deployment.md, "Registry access"'
  return "$status"
}

wait_until_healthy() {
  local deadline=$((SECONDS + HEALTH_TIMEOUT)) service container state
  while [ "$SECONDS" -lt "$deadline" ]; do
    local all_ready=1
    for service in "${SERVICES[@]}"; do
      container=$(docker compose ps -q "$service" 2>/dev/null || true)
      if [ -z "$container" ]; then all_ready=0; break; fi
      # Both images declare a HEALTHCHECK, so this is always populated.
      state=$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$container")
      [ "$state" = 'healthy' ] || [ "$state" = 'none' ] || all_ready=0
    done
    [ "$all_ready" -eq 1 ] && return 0
    sleep 3
  done
  return 1
}

# ---------------------------------------------------------------------------

cmd_install() {
  [ -f .env ] || { cp .env.example .env; say 'created .env from the example — set ADMIN_LOGIN before continuing'; }

  if [ ! -d secrets ]; then
    mkdir -p secrets && chmod 700 secrets
    # Generated here and never printed: the admin password is read once, from
    # the file, and the app forces a change at first login anyway.
    openssl rand -base64 48 | tr -d '\n' > secrets/session_secret
    openssl rand -base64 48 | tr -d '\n' > secrets/credentials_secret
    openssl rand -base64 18 | tr -d '\n' > secrets/admin_password
    chmod 600 secrets/*
    say 'generated secrets/ — read the admin password with: cat secrets/admin_password'
    say 'BACK UP secrets/credentials_secret SEPARATELY FROM THE DATABASE (see docs/security.md)'
  fi

  compose_pull
  docker compose up -d
  wait_until_healthy && say 'stack is up and healthy' || die 'stack did not become healthy; see: docker compose logs'
}

cmd_status() {
  docker compose ps
  say ''
  docker stats --no-stream --format 'table {{.Name}}\t{{.MemUsage}}\t{{.CPUPerc}}' 2>/dev/null || true
  say ''
  if [ -d "$BACKUP_DIR" ]; then
    say "backups: $(find "$BACKUP_DIR" -name '*.tar.gz' | wc -l) kept, latest $(ls -1t "$BACKUP_DIR"/*.tar.gz 2>/dev/null | head -1 || echo none)"
  else
    say 'backups: none yet'
  fi
}

cmd_check() {
  # Pulling downloads layers but restarts nothing, so this stays safe to cron.
  docker compose pull --quiet >/dev/null 2>&1 || compose_pull

  local outdated=()
  for service in "${SERVICES[@]}"; do
    service_is_outdated "$service" && outdated+=("$service")
  done

  local drifted=0
  config_is_behind && drifted=1

  if [ "${#outdated[@]}" -eq 0 ] && [ "$drifted" -eq 0 ]; then
    # Silent on the happy path so a cron entry only mails you when it matters.
    [ "${RA_VERBOSE:-0}" = '1' ] && say 'up to date'
    return 0
  fi

  [ "${#outdated[@]}" -gt 0 ] && say "new image available for: ${outdated[*]}"
  [ "$drifted" -eq 1 ] && report_config_drift
  if [ "${RA_UNATTENDED:-0}" != '1' ]; then
    say ""
    say "apply with: git pull && $0 deploy"
  fi
  return 10
}

cmd_backup() {
  local volume stamp target
  volume=$(data_volume) || die 'the api container is not running; cannot locate the data volume'
  mkdir -p "$BACKUP_DIR"
  stamp=$(date -u +%Y%m%dT%H%M%SZ)
  target="$BACKUP_DIR/ra-data-$stamp.tar.gz"

  # SQLite runs in WAL mode, so the .sqlite file alone is not a consistent
  # snapshot — the -wal and -shm sidecars are part of the state. Stopping the
  # only writer for a few seconds is the dependency-free way to get all three
  # in agreement; the alternative needs a sqlite3 binary this box may not have.
  say 'stopping api for a consistent snapshot…'
  docker compose stop api >/dev/null

  docker run --rm \
    -v "$volume":/data:ro \
    -v "$(cd "$BACKUP_DIR" && pwd)":/backup \
    alpine:3.24 \
    tar czf "/backup/$(basename "$target")" -C /data . >/dev/null

  docker compose start api >/dev/null
  say "wrote $target"

  # Retention: keep the newest N, drop the rest.
  local excess
  excess=$(ls -1t "$BACKUP_DIR"/ra-data-*.tar.gz 2>/dev/null | tail -n "+$((BACKUP_KEEP + 1))" || true)
  if [ -n "$excess" ]; then
    printf '%s\n' "$excess" | xargs -r rm --
    say "pruned $(printf '%s\n' "$excess" | wc -l) old backup(s), keeping $BACKUP_KEEP"
  fi
}

cmd_deploy() {
  if cmd_check; then
    # Silent when unattended: a cron run every few minutes must not fill a log.
    [ "${RA_UNATTENDED:-0}" = '1' ] || say 'nothing to deploy'
    return 0
  fi
  say "deploy started $(date -u +%Y-%m-%dT%H:%M:%SZ) at $(git rev-parse --short HEAD 2>/dev/null || echo '?')"

  # Refuse rather than start a new image against an old description. One
  # `git pull` fixes it; RA_SKIP_CONFIG_CHECK=1 is the escape hatch.
  if [ "${RA_SKIP_CONFIG_CHECK:-0}" != '1' ] && config_is_behind; then
    die 'deployment description is behind upstream — run: git pull'
  fi

  # Migrations are forward-only: rolling back to an older image after one has
  # applied is not supported, so the backup is what makes a rollback real.
  cmd_backup

  docker compose up -d
  if wait_until_healthy; then
    say 'deployed and healthy'
    docker image prune -f >/dev/null
  else
    say 'deployed but NOT healthy — inspect before walking away:'
    docker compose ps
    say "  docker compose logs --tail 100"
    say "  restore: $0 status  (latest backup is in $BACKUP_DIR)"
    return 1
  fi
}

# Unattended deploy, meant for cron. Trust model: only the repository owner can
# push to main, and Release only publishes `latest` after CI passed. Nothing
# reaches in from GitHub — this machine pulls — so no deploy key or SSH secret
# lives anywhere public.
cmd_auto_deploy() {
  local upstream
  upstream=$(upstream_ref) || die 'auto-deploy needs a git checkout that tracks upstream'
  git fetch --quiet origin || die 'git fetch failed'

  # Commits made here and not pushed would read as "config behind" forever.
  git merge-base --is-ancestor HEAD "$upstream" \
    || die "the checkout has commits that are not on $upstream; push or drop them"

  if [ "$(git rev-parse HEAD)" != "$(git rev-parse "$upstream")" ]; then
    # Never merge over hand edits, never follow a rewritten history.
    git diff --quiet && git diff --cached --quiet || die 'the checkout has local changes; refusing to pull'
    git merge --ff-only --quiet "$upstream" || die "$upstream is not a fast-forward of HEAD; refusing to pull"
    say "checkout updated to $(git rev-parse --short HEAD) $(date -u +%Y-%m-%dT%H:%M:%SZ)"
    # The pull may have changed this very script: run the new copy, not the one
    # bash has already loaded. Release the lock first so the new run can take it.
    exec 9>&-
    RA_UNATTENDED=1 exec "$SELF" deploy
  fi

  RA_UNATTENDED=1 cmd_deploy
}

# ---------------------------------------------------------------------------

main() {
  local command=${1:-status}
  # Cron entries can overlap when a pull is slow; a deploy racing a deploy would
  # be genuinely bad.
  exec 9>/tmp/ra-dashboard.lock
  flock -n 9 || die 'another run is in progress'

  case "$command" in
    install) cmd_install ;;
    status)  cmd_status ;;
    check)   cmd_check ;;
    deploy)  cmd_deploy ;;
    auto-deploy) cmd_auto_deploy ;;
    backup)  cmd_backup ;;
    *)       die "unknown command '$command' (install|status|check|deploy|auto-deploy|backup)" ;;
  esac
}

main "$@"
