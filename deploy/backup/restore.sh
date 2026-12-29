#!/bin/sh
# Restores a backup (ADR-0008). Run in a one-off backup container (deploy/README.md):
#   restore.sh list                     the backups there are, newest last
#   restore.sh rehearse [latest|<path>] restore into a private, temporary PostgreSQL inside this
#                                       container, show row counts and the time taken, then
#                                       discard it: the live database is never touched
#   restore.sh latest|<path> <new-db>   restore into a new database on the server, for recovery
#                                       (needs a login that may create databases: the owner)
# <path> is a name from `list`, such as hourly/kumpas-2026-12-28T160000Z.dump (copies made by
# versions before the fix of 2026-12-27 have no seconds: T1600Z). Only such names are accepted, and
# the target must be a new database: nothing existing is overwritten.
set -eu
export RCLONE_CONFIG=""

# Same destination settings as backup.sh, without running a backup.
if [ -z "${BACKUP_REMOTE:-}" ]; then
  export RCLONE_CONFIG_R2_TYPE=s3
  export RCLONE_CONFIG_R2_PROVIDER=Cloudflare
  export RCLONE_CONFIG_R2_ACCESS_KEY_ID="${BACKUP_R2_ACCESS_KEY_ID:?Set BACKUP_R2_ACCESS_KEY_ID}"
  export RCLONE_CONFIG_R2_SECRET_ACCESS_KEY="${BACKUP_R2_SECRET_ACCESS_KEY:?Set BACKUP_R2_SECRET_ACCESS_KEY}"
  export RCLONE_CONFIG_R2_ENDPOINT="https://${BACKUP_R2_ACCOUNT_ID:?Set BACKUP_R2_ACCOUNT_ID}.r2.cloudflarestorage.com"
  export RCLONE_CONFIG_R2_NO_CHECK_BUCKET=true
  BACKUP_REMOTE="r2:${BACKUP_R2_BUCKET:?Set BACKUP_R2_BUCKET}"
fi

usage="usage: restore.sh list | rehearse [latest|<path>] | latest|<path> <new-database>"
file=/tmp/restore.dump
scratch=/tmp/rehearsal

cleanup() {
  if [ -f "$scratch/PG_VERSION" ]; then
    pg_ctl --pgdata "$scratch" --mode immediate stop >/dev/null 2>&1 || true
  fi
  rm -rf "$file" "$scratch"
}
trap cleanup EXIT
trap 'exit 1' INT TERM

# Downloads backup $1 ("latest" or a name from `list`) to $file.
fetch() {
  source_name="$1"
  if [ "$source_name" = "latest" ]; then
    source_name="hourly/$(rclone lsf --files-only "${BACKUP_REMOTE}/hourly" | sort | tail -n 1)"
  fi
  # Only names backup.sh writes: a planted file with another name is never restored.
  if ! printf %s "$source_name" |
    grep -Eq '^(hourly|daily|weekly)/kumpas-[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{4}([0-9]{2})?Z\.dump$'; then
    echo "Not a backup name: ${source_name}. See restore.sh list." >&2
    exit 2
  fi
  rclone copyto --quiet "${BACKUP_REMOTE}/${source_name}" "$file"
}

# Restores $file into database $1 and prints how long it took and a few row counts.
restore_into() {
  started=$(date +%s)
  pg_restore --no-owner --no-privileges --exit-on-error --dbname "$1" "$file"
  echo "Restored ${source_name} into $1 in $(($(date +%s) - started)) s. Rows:"
  psql --dbname "$1" --no-psqlrc --tuples-only --command \
    "SELECT 'organization', count(*) FROM organization UNION ALL SELECT 'booking', count(*) FROM booking UNION ALL SELECT 'user', count(*) FROM \"user\";"
}

case "${1:-}" in
  list)
    rclone lsf --recursive --files-only "$BACKUP_REMOTE" | sort
    ;;
  rehearse)
    fetch "${2:-latest}"
    # A throwaway server in this container, reachable only through its own socket.
    initdb --pgdata "$scratch" --username postgres --auth trust >/tmp/initdb.log 2>&1 ||
      { cat /tmp/initdb.log >&2; exit 1; }
    pg_ctl --pgdata "$scratch" --wait --silent \
      --options "-c listen_addresses='' -k /tmp -c shared_buffers=16MB" start >/dev/null
    export PGHOST=/tmp PGUSER=postgres PGPASSWORD=''
    createdb kumpas
    restore_into kumpas
    echo "The rehearsal copy is discarded now."
    ;;
  '' | -*)
    echo "$usage" >&2
    exit 2
    ;;
  *)
    target="${2:?$usage}"
    case "$target" in
      *[!a-z0-9_]*)
        echo "Use lowercase letters, digits and _ in the database name." >&2
        exit 2
        ;;
    esac
    if [ "$target" = "${PGDATABASE:-}" ]; then
      echo "Refusing to restore into the live database (${target})." >&2
      exit 2
    fi
    fetch "$1"
    # createdb refuses a name that exists: nothing is overwritten.
    createdb "$target"
    restore_into "$target"
    echo "Run migrate against ${target} before using it: it sets the API's and backups' access."
    ;;
esac
