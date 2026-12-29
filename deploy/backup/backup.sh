#!/bin/sh
# Hourly PostgreSQL backups to a private Cloudflare R2 bucket (ADR-0008).
#   backup.sh once   one backup now, then prune old copies
#   backup.sh loop   one now, then one at the start of every hour (the container's default)
# Kept: hourly copies 48 hours, daily copies (00:00 Manila) 14 days, weekly copies (Monday
# 00:00 Manila) 8 weeks. Connection: the standard PGHOST, PGUSER, PGPASSWORD, PGDATABASE (the
# kumpas_backup login, which can read everything and change nothing).
# Destination: BACKUP_R2_* (an R2 token for the backup bucket only), or BACKUP_REMOTE to test
# with any rclone destination (a local folder, for example). Secrets are never printed.
# With SENTRY_DSN set, each backup's result is a check-in to the Sentry cron monitor
# `kumpas-backup`, created by the first one: Sentry opens an issue when two hourly backups in a
# row fail or don't arrive (deploy/README.md, "Error reporting").
set -eu

if [ -z "${BACKUP_REMOTE:-}" ]; then
  : "${BACKUP_R2_ACCOUNT_ID:?Set BACKUP_R2_ACCOUNT_ID}" "${BACKUP_R2_BUCKET:?Set BACKUP_R2_BUCKET}"
  export RCLONE_CONFIG_R2_TYPE=s3
  export RCLONE_CONFIG_R2_PROVIDER=Cloudflare
  export RCLONE_CONFIG_R2_ACCESS_KEY_ID="${BACKUP_R2_ACCESS_KEY_ID:?Set BACKUP_R2_ACCESS_KEY_ID}"
  export RCLONE_CONFIG_R2_SECRET_ACCESS_KEY="${BACKUP_R2_SECRET_ACCESS_KEY:?Set BACKUP_R2_SECRET_ACCESS_KEY}"
  export RCLONE_CONFIG_R2_ENDPOINT="https://${BACKUP_R2_ACCOUNT_ID}.r2.cloudflarestorage.com"
  # The token may reach this bucket only: do not ask to list or create buckets.
  export RCLONE_CONFIG_R2_NO_CHECK_BUCKET=true
  BACKUP_REMOTE="r2:${BACKUP_R2_BUCKET}"
fi
export BACKUP_REMOTE

# Settings come from the environment only: no config file.
export RCLONE_CONFIG=""

log() { echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) backup: $*"; }

# Deletes copies older than $2 in folder $1; a folder not made yet has nothing to delete.
prune() {
  rclone lsf --max-depth 1 "${BACKUP_REMOTE}/$1" >/dev/null 2>&1 || return 0
  rclone delete --quiet --min-age "$2" "${BACKUP_REMOTE}/$1"
}

# Dumps, checks and uploads $1, as $2. Sign-in sessions and one-time email links are left out
# (their table rows, not the tables): a copied backup must not let anyone in. After a restore,
# people sign in again and ask for new links.
store() {
  pg_dump --format=custom --no-owner --no-privileges \
    --exclude-table-data=session --exclude-table-data=verification --file "$1" || return 1
  # A dump pg_restore cannot read is no backup.
  pg_restore --list "$1" >/dev/null || return 1
  rclone copyto --quiet "$1" "${BACKUP_REMOTE}/hourly/$2" || return 1
}

once() {
  # To the second: a release's container backs up as it starts, often in the same minute as the
  # copy deploy.sh has just made, and the bucket's lock refuses to overwrite that one.
  stamp=$(date -u +%Y-%m-%dT%H%M%SZ)
  name="kumpas-${stamp}.dump"
  file="/tmp/${name}"
  # The dump holds guests' details: never leave it behind, whether or not it was stored.
  if ! store "$file" "$name"; then
    rm -f "$file"
    return 1
  fi
  size=$(wc -c <"$file")
  rm -f "$file"

  # Midnight in Manila and Kuala Lumpur (UTC+8) is 16:00 UTC.
  if [ "$(date -u +%H)" = "16" ]; then
    rclone copyto --quiet "${BACKUP_REMOTE}/hourly/${name}" "${BACKUP_REMOTE}/daily/${name}" || return 1
    if [ "$(date -u +%u)" = "7" ]; then
      rclone copyto --quiet "${BACKUP_REMOTE}/hourly/${name}" "${BACKUP_REMOTE}/weekly/${name}" || return 1
    fi
  fi

  # The bucket's lock rules (deploy/README.md) refuse deleting a copy younger than these ages.
  prune hourly 48h || return 1
  prune daily 14d || return 1
  prune weekly 56d || return 1

  touch /tmp/last-success
  log "stored ${name} (${size} bytes)"
}

# Tells Sentry's cron monitor the result, $1 = ok or error. Best effort: a backup never fails
# because Sentry could not be reached. The DSN (scheme://key@host/project) gives the address;
# neither is printed.
checkin() {
  [ -n "${SENTRY_DSN:-}" ] || return 0
  scheme=${SENTRY_DSN%%://*}
  rest=${SENTRY_DSN#*://}
  key=${rest%%@*}
  rest=${rest#*@}
  host=${rest%%/*}
  project=${rest##*/}
  # Hourly on the hour (UTC); an issue after 2 failed or missed hours, closed by the next success.
  body=$(printf '{"status":"%s","environment":"%s","monitor_config":{"schedule":{"type":"crontab","value":"0 * * * *"},"timezone":"UTC","checkin_margin":30,"max_runtime":30,"failure_issue_threshold":2,"recovery_threshold":1}}' \
    "$1" "${SENTRY_ENVIRONMENT:-production}")
  curl -fsS --max-time 10 -o /dev/null -H 'Content-Type: application/json' --data "$body" \
    "${scheme}://${host}/api/${project}/cron/kumpas-backup/${key}/" 2>/dev/null ||
    log "could not tell Sentry the result ($1)"
}

# One backup, its result told to Sentry.
run_once() {
  if once; then
    checkin ok
  else
    checkin error
    return 1
  fi
}

case "${1:-loop}" in
  once)
    run_once
    ;;
  loop)
    while true; do
      # A failure is logged and tried again next hour; the health check turns unhealthy after two.
      run_once || log "FAILED: see the lines above"
      now=$(date -u +%s)
      sleep $((3600 - now % 3600))
    done
    ;;
  *)
    echo "usage: backup.sh once|loop" >&2
    exit 2
    ;;
esac
