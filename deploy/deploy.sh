#!/usr/bin/env bash
# Deploys a Kumpas release on the server (ADR-0008): ./deploy.sh <tag>
#   <tag>  the short SHA of a commit whose CI run is green (its images are published then)
# Run from the folder holding compose.yml and .env.production (/opt/kumpas). In order:
#   1. pulls the release's images        (fails: nothing changed)
#   2. backs up the database now         (fails: nothing changed; --skip-backup to go on)
#   3. applies the release's migrations  (fails: the running version is untouched)
#   4. starts the release, waits until every service is healthy and the site answers
#   5. on success, writes KUMPAS_TAG to .env.production; if it does not come up, starts the
#      previous version again (its migrations stay: safe when they only added things)
# Every run is logged to deploys.log. Settings are read, never printed.
set -euo pipefail

cd "$(dirname "$0")"
ENV_FILE=.env.production
LOG_FILE=deploys.log
READY_TRIES=12 # 12 × 5 s

usage() {
  echo "Usage: ./deploy.sh <tag> [--skip-backup]" >&2
  echo "  <tag>  a commit's short SHA, from a green CI run (git log --oneline)" >&2
  exit 2
}

say() { echo "deploy: $*"; }
log() { echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) $*" >>"$LOG_FILE"; }

# A setting's value from the env file, without running the file (it may hold anything).
setting() { grep -E "^$1=" "$ENV_FILE" | tail -n 1 | cut -d= -f2- || true; }

TAG="${1:-}"
SKIP_BACKUP=false
[ "${2:-}" = "--skip-backup" ] && SKIP_BACKUP=true
[ $# -le 2 ] || usage
[ -n "${2:-}" ] && [ "$SKIP_BACKUP" = false ] && usage
[[ "$TAG" =~ ^[0-9a-f]{7,40}$ ]] || usage
[ -f "$ENV_FILE" ] || { say "$ENV_FILE not found here ($(pwd))"; exit 1; }
[ -f compose.yml ] || { say "compose.yml not found here ($(pwd))"; exit 1; }

# One deploy at a time.
exec 9>.deploy.lock
flock -n 9 || { say "another deploy is running"; exit 1; }

PREVIOUS="$(setting KUMPAS_TAG)"
ORIGIN="$(setting PUBLIC_ORIGIN)"
[ -n "$ORIGIN" ] || { say "PUBLIC_ORIGIN is not set in $ENV_FILE"; exit 1; }
if [ "$PREVIOUS" = "$TAG" ]; then
  say "$TAG is already the version in $ENV_FILE; starting it again"
fi

# The tag comes from the environment, which outranks the env file, so the file changes only
# once the release is up.
compose() { KUMPAS_TAG="$1" docker compose --env-file "$ENV_FILE" "${@:2}"; }

ready() {
  local i
  for ((i = 1; i <= READY_TRIES; i++)); do
    if curl -fsS --max-time 10 "$ORIGIN/api/v1/health/ready" >/dev/null 2>&1; then return 0; fi
    sleep 5
  done
  return 1
}

fail() {
  say "$1"
  log "$TAG failed: $1 (still running: ${PREVIOUS:-none})"
  exit 1
}

say "deploying $TAG (now running: ${PREVIOUS:-none})"
log "$TAG started (from ${PREVIOUS:-none})"

say "1/4 pulling the images"
compose "$TAG" pull --quiet ||
  fail "no images for $TAG: check that its CI run is green and 'Docker images' published"

if [ "$SKIP_BACKUP" = true ]; then
  say "2/4 backup skipped (--skip-backup)"
  log "$TAG backup skipped"
else
  say "2/4 backing up the database"
  # The running backup service makes one copy now (backup.sh once), as it does every hour.
  compose "${PREVIOUS:-$TAG}" exec -T backup backup.sh once ||
    fail "the backup failed: nothing changed. Check 'docker compose logs backup', or run again with --skip-backup"
fi

say "3/4 applying migrations"
compose "$TAG" run --rm migrate ||
  fail "migrations failed: the running version is untouched. Check the output above"

say "4/4 starting $TAG"
if compose "$TAG" up -d --wait --wait-timeout 180 && ready; then
  # Only now does the env file name the new version, keeping its other lines and permissions.
  updated="$(mktemp "$ENV_FILE.XXXXXX")"
  sed "s/^KUMPAS_TAG=.*/KUMPAS_TAG=$TAG/" "$ENV_FILE" >"$updated"
  cat "$updated" >"$ENV_FILE" && rm -f "$updated"
  log "$TAG deployed"
  say "done: $TAG is live at $ORIGIN"
  [ -n "$PREVIOUS" ] && [ "$PREVIOUS" != "$TAG" ] && say "to go back: ./deploy.sh $PREVIOUS"
  exit 0
fi

say "$TAG did not come up healthy"
if [ -z "$PREVIOUS" ] || [ "$PREVIOUS" = "$TAG" ]; then
  fail "no previous version to go back to: check 'docker compose ps' and the logs"
fi
say "starting $PREVIOUS again"
if compose "$PREVIOUS" up -d --wait --wait-timeout 180 && ready; then
  log "$TAG failed to start; rolled back to $PREVIOUS"
  say "rolled back: $PREVIOUS is live again. $TAG's migrations stay applied (fine when they only add)"
else
  log "$TAG failed to start; rollback to $PREVIOUS also unhealthy"
  say "the rollback to $PREVIOUS is not healthy either: check 'docker compose ps' and the logs"
fi
exit 1
