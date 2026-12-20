#!/bin/sh
# The migrate image's command (ADR-0008): apply migrations, then give the API and the backups
# their own limited database logins, so neither connects as the database's owner.
#   DATABASE_URL              the owner (POSTGRES_USER), who runs migrations
#   KUMPAS_APP_DB_PASSWORD    the API's login, kumpas_app: read and write table rows only
#   KUMPAS_BACKUP_DB_PASSWORD the backups' login, kumpas_backup: read everything, change nothing
# Safe to run again: roles are created once, and their passwords and grants set on every run, so
# tables added by a migration (or a restored database) are covered. Passwords are never printed.
set -eu
# Prisma is called from node_modules, not through pnpm: corepack cached pnpm for root at build
# time, and this runs as node, so `pnpm exec` would download pnpm from npm on every deploy.

app_password="${KUMPAS_APP_DB_PASSWORD:?Set KUMPAS_APP_DB_PASSWORD}"
backup_password="${KUMPAS_BACKUP_DB_PASSWORD:?Set KUMPAS_BACKUP_DB_PASSWORD}"
# The passwords go into SQL: allow only characters that need no quoting (openssl rand -hex 24).
for password in "$app_password" "$backup_password"; do
  if ! printf %s "$password" | grep -Eq '^[A-Za-z0-9]{24,}$'; then
    echo "Database passwords must be at least 24 letters and digits (openssl rand -hex 24)." >&2
    exit 2
  fi
done

./node_modules/.bin/prisma migrate deploy

./node_modules/.bin/prisma db execute --stdin <<SQL
DO \$\$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'kumpas_app') THEN
    CREATE ROLE kumpas_app;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'kumpas_backup') THEN
    CREATE ROLE kumpas_backup;
  END IF;
END
\$\$;
ALTER ROLE kumpas_app WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD '${app_password}';
ALTER ROLE kumpas_backup WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD '${backup_password}';
GRANT pg_read_all_data TO kumpas_backup;
GRANT USAGE ON SCHEMA public TO kumpas_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO kumpas_app;
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO kumpas_app;
REVOKE ALL ON TABLE public._prisma_migrations FROM kumpas_app;
SQL
echo "Migrations applied; database logins kumpas_app and kumpas_backup are up to date."
