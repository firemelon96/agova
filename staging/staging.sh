#!/usr/bin/env bash
# Staging on the developer's Mac (README, "Staging on your Mac").
#   staging.sh up [branch] [https address]
#                           builds a branch's last commit (this checkout's by default), applies its
#                           migrations to staging's database and starts it; made-up data goes in once.
#                           With a tunnel's https address, online payments are on
#   staging.sh stop         stops it and keeps its database
#   staging.sh reset        deletes staging's database, saved emails, photos and payment secret,
#                           nothing else
set -euo pipefail

cd "$(dirname "$0")"
REPO="$(git rev-parse --show-toplevel)"
LOCAL=http://127.0.0.1:3100

say() { echo "staging: $*"; }
compose() { docker compose --file compose.yaml "$@"; }
query() { compose exec -T db psql -U staging -d staging -Atc "$1"; }

up() {
  local ref="${1:-HEAD}" tunnel="${2:-}" commit
  tunnel="${tunnel%/}"
  if [ -n "$tunnel" ]; then
    if [[ ! "$tunnel" =~ ^https://[A-Za-z0-9.-]+$ ]]; then
      say "the tunnel must be an https address with no path, such as https://example.ngrok-free.app"
      exit 1
    fi
    # PayMongo refuses return links that are not https, so the whole site opens at the tunnel.
    export STAGING_ORIGIN="$tunnel"
    # Kept between starts: keys saved with another secret can't be read.
    [ -s .payment-secret ] || (umask 077 && openssl rand -hex 32 >.payment-secret)
    STAGING_PAYMENT_SECRET="$(cat .payment-secret)"
    export STAGING_PAYMENT_SECRET
  fi
  commit="$(git rev-parse --verify --quiet "$ref^{commit}")" || {
    say "there is no branch or commit called \"$ref\" here."
    exit 1
  }
  if [ "$ref" = HEAD ] && [ -n "$(git -C "$REPO" status --porcelain)" ]; then
    say "note: changes you have not committed are left out."
  fi

  # Built from the commit, not the working folder, so any branch runs without switching to it.
  STAGING_SOURCE="$(mktemp -d)"
  export STAGING_SOURCE
  trap 'rm -rf "$STAGING_SOURCE"' EXIT
  git -C "$REPO" archive "$commit" | tar -x -C "$STAGING_SOURCE"

  compose up --detach --wait db
  refuse_older_code

  say "building $(git log -1 --format='%h %s' "$commit")"
  compose --profile tools build migrate api web
  compose run --rm migrate
  mkdir -p .outbox .photos
  compose up --detach --wait api web

  if [ "$(query 'SELECT count(*) FROM organization')" = 0 ]; then
    node seed.mjs || {
      say "the made-up data is incomplete. Run \"pnpm staging:reset\", then start again."
      exit 1
    }
  fi
  say "$ref ($(git rev-parse --short "$commit")) is running at ${tunnel:-$LOCAL}"
  say "sign in as owner@example.test, password: staging-password"
  if [ -n "$tunnel" ]; then
    say "online payments are on. Connect PayMongo TEST keys only (pk_test_, sk_test_): live keys"
    say "would take real money. Anyone with the address can open it until you stop the tunnel."
  fi
}

# Migrations only go forward: code from before one of them may not work with this database.
refuse_older_code() {
  [ "$(query "SELECT to_regclass('_prisma_migrations') IS NOT NULL")" = t ] || return 0
  local name
  for name in $(query 'SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL'); do
    if [ ! -d "$STAGING_SOURCE/packages/db/prisma/migrations/$name" ]; then
      say "staging's database already has the migration $name, which this branch does not."
      say "Run \"pnpm staging:reset\" first to start again from an empty database."
      exit 1
    fi
  done
}

case "${1:-}" in
  up) up "${2:-}" "${3:-}" ;;
  stop) compose stop ;;
  reset)
    compose down --volumes
    rm -rf .outbox .photos .payment-secret
    ;;
  *)
    echo "Usage: staging.sh up [branch] [https address] | stop | reset" >&2
    exit 2
    ;;
esac
