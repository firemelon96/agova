# Deploying Kumpas (ADR-0008)

Kumpas runs on one VPS (Hostinger KVM 1, Malaysia) next to the server's other sites: the web
app, the API and PostgreSQL in Docker, behind the server's nginx, with hourly database backups
to a private Cloudflare R2 bucket. CI builds the images; the server only pulls and runs them.

| File | What it is |
| --- | --- |
| [compose.yml](compose.yml) | The production services: `db`, `api`, `web`, `backup`, and `migrate` (run before each start) |
| [.env.production.example](.env.production.example) | Every setting, with placeholders. The filled-in copy lives only on the server. |
| [nginx/kumpas.conf](nginx/kumpas.conf) | The nginx site: HTTPS, the forwarding headers the apps rely on, logs without query strings |
| [domain.sh](domain.sh) | Sets up a business's own domain: certificate, nginx, then live |
| [backup/](backup/) | The backup image: `backup.sh` (hourly) and `restore.sh` |
| [RELEASE_CHECKLIST.md](RELEASE_CHECKLIST.md) | What to check before, during and after every release |
| [SECRETS.md](SECRETS.md) | Where each production secret lives, and how to change it |
| [SERVER_LOST.md](SERVER_LOST.md) | What to keep ready, and how to bring Kumpas back on a new server |

Images, published by CI on every push to `main`, tagged with the commit's short SHA and `main`:
`ghcr.io/firemelon96/agova-{api,web,migrate,backup}`.

## One-time setup

Replace `kumpas.example.com` with the pilot's subdomain throughout.

1. **DNS.** An `A` record for the subdomain to the VPS's IP. If the zone is on Cloudflare, keep it
   **DNS only** (grey cloud): nginx reads the client's address from the connection, and the rate
   limits depend on it (ADR-0009). Proxying through Cloudflare needs nginx's `real_ip` settings
   first.
2. **Backup bucket.** In Cloudflare R2, create a private bucket (for example `kumpas-backups`;
   no public access, no custom domain) and an API token with **Object Read & Write** on that
   bucket only. It is not the photos' token. Then, in the bucket's settings, add **bucket lock
   rules** so that even this token cannot delete or overwrite a recent copy (if the server is
   broken into, the backups survive): prefix `hourly/` 2 days, `daily/` 14 days, `weekly/` 56
   days. They match how long `backup.sh` keeps each copy, so its own clean-up still works.
3. **GitHub.**
   - Repository variable (Settings → Secrets and variables → Actions → Variables):
     `MEDIA_PUBLIC_URL`, the photos' public origin. The web image reads it when it is built.
   - Push to `main`, wait for CI, and check under the repository's **Packages** that the four
     images exist and are **private**.
   - Create a classic personal access token with only `read:packages`, for the server.
4. **Server.**

   ```bash
   # Swap, as a safety net on 4 GB (skip if the server has some: swapon --show)
   sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile \
     && sudo swapon /swapfile && echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
   # Only SSH and the web are reachable from outside (check your other sites first: sudo ufw status)
   sudo ufw allow OpenSSH && sudo ufw allow 'Nginx Full' && sudo ufw enable
   # Docker 28 or later: older versions let neighbours on the host's network reach ports
   # published on 127.0.0.1
   docker version --format '{{.Server.Version}}'
   # Pull access to the images: paste the token at the prompt, so it stays out of the history
   read -rs GHCR_TOKEN && printf %s "$GHCR_TOKEN" | docker login ghcr.io -u firemelon96 --password-stdin; unset GHCR_TOKEN
   sudo mkdir -p /opt/kumpas && sudo chown "$USER" /opt/kumpas
   ```

   Give the token an expiry date and renew it. Copy `compose.yml`, `deploy.sh` and
   `.env.production.example` to `/opt/kumpas`, then:

   ```bash
   cd /opt/kumpas
   cp .env.production.example .env.production && chmod 600 .env.production
   nano .env.production   # fill in; keep every secret in a password manager too
   ```

5. **nginx and HTTPS.** Copy `nginx/kumpas.conf` to `/etc/nginx/conf.d/` (or `sites-available`
   with a link in `sites-enabled`) and replace the domain. The certificate does not exist yet, so
   first keep only the port-80 `server` block, then:

   ```bash
   sudo mkdir -p /var/www/certbot
   sudo nginx -t && sudo systemctl reload nginx
   sudo certbot certonly --webroot -w /var/www/certbot -d kumpas.example.com
   ```

   Put the 443 block back, then `sudo nginx -t && sudo systemctl reload nginx`. Certbot renews
   on its own; check with `sudo certbot renew --dry-run`.

6. **Logs: 14 days, then deleted** (owner decision 2026-12-20; the privacy policy says so). The
   containers log to the server's systemd journal (`compose.yml`), which deletes old entries:

   ```bash
   sudo mkdir -p /etc/systemd/journald.conf.d
   printf '[Journal]\nStorage=persistent\nMaxRetentionSec=14day\nMaxFileSec=1day\nSystemMaxUse=1G\n' \
     | sudo tee /etc/systemd/journald.conf.d/kumpas.conf
   sudo systemctl restart systemd-journald
   ```

   This applies to the whole server's journal, its own system logs included. `MaxFileSec` starts a
   new journal file every day, so whole days expire on time. Then nginx's files: in
   `/etc/logrotate.d/nginx`, the block for `/var/log/nginx/*.log` should say `daily` and
   `rotate 14` (Ubuntu's default); check with `grep -A10 nginx /etc/logrotate.d/nginx`.
   `docker compose logs` keeps working; `journalctl CONTAINER_NAME=kumpas-api-1 --since today`
   reads the same lines.

## Every update: `deploy.sh`

Follow [RELEASE_CHECKLIST.md](RELEASE_CHECKLIST.md) for each release. Once a commit's CI run is green (its "Docker images" job published the images), on the server:

```bash
cd /opt/kumpas
./deploy.sh 6f8c695          # the commit's short SHA
```

It pulls the release's images, backs up the database (one copy now, as every hour), applies the
migrations, starts the release and waits until every service is healthy and
`/api/v1/health/ready` answers through nginx. Only then does it write `KUMPAS_TAG` in
`.env.production`. If a step fails before the start, the running version is untouched. If the
release does not come up healthy, it starts the previous version again and says so; its
migrations stay applied, which is safe when they only add things (check before going back past
a migration that removes or renames). Every run is a line in `deploys.log`; it ends with the
command to go back (`./deploy.sh <previous>`). `--skip-backup` skips the copy (when the backup
service itself is broken). Two deploys cannot run at once.

When `compose.yml`, `deploy.sh` or `domain.sh` change in the repository, copy them to the server before the
next deploy; `.env.production.example` lists any new setting.

## The first start, or by hand

```bash
cd /opt/kumpas
# KUMPAS_TAG in .env.production: the short SHA of a commit CI built and published
docker compose --env-file .env.production pull
# Migrations, then the API's and backups' own logins (kumpas_app, kumpas_backup)
docker compose --env-file .env.production run --rm migrate
docker compose --env-file .env.production up -d
docker compose --env-file .env.production ps        # all healthy
curl -fsS https://kumpas.example.com/api/v1/health
```

To roll back, set the previous `KUMPAS_TAG` and `up -d`. Migrations do not run backwards: going
back past a release with a migration is safe only if that migration only added things, so check
the migrations in between first.

Operator commands run in the API container, for example:

```bash
docker compose --env-file .env.production exec api node dist/org-create.js --name "Business" --owner-email owner@example.com --owner-name "Owner Name"
docker compose --env-file .env.production exec api node dist/create-user.js --email person@example.com --name "Person Name"
docker compose --env-file .env.production exec api node dist/org-set-plan.js --help
```

## Businesses' own domains

A business on the Website plan can use its own domain (ADR-0017 decision 8). The owner adds it on
the Website page's **Domain** tab and copies the records shown there to the domain's provider.
Kumpas checks them every hour and emails `CONTACT_EMAIL` when they are right: "Domain ready to set
up". Then, on the server:

```bash
cd /opt/kumpas
sudo ./domain.sh list                # every domain, and its status
sudo ./domain.sh add example.com     # without www
```

`add` checks the records again, gets the certificate, turns the address on in nginx, tries it over
HTTPS, and only then makes it live; the owner is emailed. It writes one file of its own next to
`kumpas.conf` (`zz-kumpas-<domain>.conf`) and never touches another site's: it refuses a domain
that another site here already answers for, or whose certificate it did not make. nginx reloads only when
its test passes; if not, the file is put back as it was. If a step fails, fix what it says and run
it again: nothing is done twice. Every run is a line in `domains.log`.

**Once, before the first domain:**

1. Copy `domain.sh` to `/opt/kumpas` (`chmod +x domain.sh`).
2. Set `DOMAIN_TARGET_IP` in `.env.production` to this server's public IPv4 address, then
   `docker compose --env-file .env.production up -d`. Until then no business sees the Domain tab.
   Set it only after the security review and the trial with a domain of our own (ADR-0017).
3. Check that `CONTACT_EMAIL` is set, or nobody is told when a domain is ready.

**After that, by itself:** live domains are checked every day, and certbot renews their
certificates and reloads nginx. If a domain stops pointing here, it is switched off, and the owner
and admins are emailed. It comes back within about an hour of its records being right.

**When a business removes its domain**, or loses it, take it off the server too, or certbot keeps
trying to renew it: `sudo ./domain.sh remove example.com`. It refuses while a business still uses
the domain. It deletes only what it set up itself. Compare `sudo ./domain.sh list` with `ls /etc/nginx/*/zz-kumpas-*` now and then.

`domain.sh` runs with full rights from a folder your own login can write to, so whoever gets that
login could change it before the next `sudo`. That login can already do as much if it runs Docker
without `sudo`: protect it with an SSH key, and never share it.

## Moving to another domain

How Kumpas moved from `kumpas.palawanwebsolutions.com` to `getkumpas.com` (2026-12-18). The
address is a setting, so no code changes.

1. DNS: an `A` record for the new name (and a `CNAME` for `www`) to the server, DNS only.
2. Certificate: a port-80 `server` block for the new names, `sudo nginx -t`, reload, then
   `sudo certbot certonly --webroot -w /var/www/certbot -d <new> -d www.<new>`.
3. nginx: the app's 443 block takes the new name and certificate; `www` and the old name get
   443 blocks that `return 301 https://<new>$request_uri` (the old name on its own
   certificate, which certbot keeps renewing). Check with `sudo nginx -t`, but reload together
   with the next step.
4. `.env.production`: `PUBLIC_ORIGIN=https://<new>`, `WEBHOOK_BASE_URL` empty or the same; then
   `sudo systemctl reload nginx` and `docker compose --env-file .env.production up -d`
   (`restart` does not read changed settings).
5. Email: add `mail.<new>` in Resend, add its records (and `_dmarc.mail`, `v=DMARC1; p=none;`),
   verify, then set `EMAIL_FROM` and `up -d`. A Resend API key limited to the old domain is
   refused with HTTP 400: create one for the new domain first. Test with
   `docker compose --env-file .env.production exec api node dist/email-test.js --to <you>`.

What a move breaks, on purpose or not:

- Everyone signs in again: cookies belong to the old name.
- Booking links in older emails keep working through the redirect.
- A widget pasted from the old name stops working: `embed.js` only listens to its own origin,
  and the redirect moves the widget's window to the new one. Operators copy the code again.
- PayMongo webhooks registered on the old name do not follow redirects: each business that
  connected PayMongo disconnects and connects it again.

## Backups and restore

The `backup` service stores a backup every hour (`hourly/`, kept 48 hours), a daily copy at
midnight Manila time (`daily/`, 14 days) and a weekly one (`weekly/`, 8 weeks). It turns
unhealthy in `docker compose ps` if two hours pass without a backup, and Sentry emails the owner
(step 6 of "Error reporting"). Its log:

```bash
docker compose --env-file .env.production logs --tail 20 backup
```

**Rehearse a restore before real bookings, and every few months.** The rehearsal restores into
a temporary PostgreSQL inside a one-off container, shows how long it took and a few row counts,
then throws it away. The live database is never touched:

```bash
docker compose --env-file .env.production run --rm backup restore.sh list
docker compose --env-file .env.production run --rm backup restore.sh rehearse latest
```

Names have the time to the second since the fix of 2026-12-27 (`…T014348Z.dump`; before, `…T0143Z.dump`).
A version from before it lists the new names but refuses to restore them: use a newer backup image.

Write down how long it took. **If the server is lost** (the whole checklist is
[SERVER_LOST.md](SERVER_LOST.md)): set up a new one as above with the same
`.env.production` (from the password manager, above all `PAYMENT_KEYS_SECRET` and
`BETTER_AUTH_SECRET`) and start `db` only (`up -d db`). Restore into a new database as the
owner, pasting `POSTGRES_PASSWORD` at the prompt:

```bash
read -rs PGPASSWORD && export PGPASSWORD
docker compose --env-file .env.production run --rm -e PGUSER=kumpas -e PGPASSWORD \
  backup restore.sh latest kumpas_restored
unset PGPASSWORD
```

Then set `POSTGRES_DB=kumpas_restored` in `.env.production`, run `migrate` (it gives the API's
and backups' logins their access to it) and `up -d`. Everyone signs in again: backups leave out
sign-in sessions and one-time email links.

The backups hold guests' names, emails and phones, password hashes, and the businesses' PayMongo
keys encrypted with `PAYMENT_KEYS_SECRET` (kept apart from the backups). They are not encrypted
by Kumpas itself: keep the bucket private and its token limited to it.

## Error reporting (Sentry)

The API and the web server report unexpected errors to Sentry when `SENTRY_DSN` is set
(PILOT_READINESS D3): every 500, every error-level log line (such as a failed hold sweep or a
given-up email) and a crash. Errors only: no tracing, no session replay, nothing from the
browser. Before an event leaves the server it is rebuilt from an allowlist: the error's type,
its message with emails, phone numbers, tokens and queries masked, the stack, and tags (`service`,
`event`, the request's method and path or route pattern, its request id). No request body,
header, cookie, user, IP address or log field is sent. The request id matches the API's log line
(`docker compose logs api | grep <id>`) and the error page's code.

1. Create a Sentry account in the **EU** region (sentry.io, data stored in Germany) and one
   project, platform **Node.js**. Under the project's settings, turn on **Data Scrubbing** and
   **Prevent Storing of IP Addresses** as a second safeguard.
2. Copy the project's DSN (Settings → Client Keys) into `SENTRY_DSN` in `.env.production`. It
   only lets a server send events, but keep it out of the repository like the rest.
3. Copy `compose.yml` to `/opt/kumpas` if it changed, and run `./deploy.sh`. Events name the
   deployed commit as their release.
4. Set an alert (Alerts → Create Alert → Issues) to email you on a new issue.
5. Sentry groups repeats of one error into one issue, and step 4's alert fires only when an issue
   is new, so a second outage of the same kind would be silent. Two more conditions (Sentry's
   wording may differ slightly):
   - In step 4's alert, also fire when **the issue changes state from resolved to unresolved**,
     so an error that comes back after you resolved it alerts again. Resolve an issue once it is
     fixed, rather than leaving it open.
   - A second alert: **the issue is seen more than 5 times in one hour**, filtered to events whose
     **message contains `Email given up`**, so emails failing for a while keep alerting. Booking
     emails that fail are worth the same rule: `Could not email the guest` and
     `Online booking email failed to send`.
6. **Backups that stop.** With `SENTRY_DSN` set, the backup service sends each hourly backup's
   result to a Sentry cron monitor, `kumpas-backup`, which Sentry creates from the first one
   (Crons in the sidebar; the free plan includes one monitor). Sentry opens an issue when two
   backups in a row fail or don't arrive, and closes it at the next good one. After the first
   deploy with it, open the monitor, check that it shows a recent "OK", and make sure its issues
   email you (the monitor's alert settings, or step 4's alert if it covers cron issues).

## Looking at the database

The database listens on the server's `127.0.0.1:5433` only (`KUMPAS_DB_PORT`), never on a
public address. From your computer, open an SSH tunnel, then point a desktop client (DBeaver
Community, Beekeeper Studio or pgAdmin) at `localhost:5433`. To look around, sign in as
`kumpas_backup` (`KUMPAS_BACKUP_DB_PASSWORD`), which can read everything and change nothing; the
owner (`POSTGRES_*`) only when you must change something:

```bash
ssh -N -L 5433:127.0.0.1:5433 you@server
```

Change data through Kumpas, not by editing rows: seat counts, payment states and booking history
are kept consistent by the API.

## Before go-live

Work through ADR-0009's production checklist
([docs/decisions/ADR-0009-session-verification-same-origin-proxy.md](../docs/decisions/ADR-0009-session-verification-same-origin-proxy.md)).
This setup covers: TLS 1.2 and 1.3 at nginx with HTTP redirected; `X-Forwarded-For` overwritten;
only nginx reaches the web app and only the web app the API; access logs without query strings.
Check after the first deployment that the API's rate limits see each visitor's own address: the
API accepts one address in `X-Forwarded-For`, and if the web app's proxy adds its own, every
visitor shares one limit (ADR-0009). If nginx on this server has no default server of its own,
add one that answers unknown names with `return 444;`, so this site only answers its own name. Still to do
by hand: Resend click and open tracking off; the support contact; the privacy policy and terms;
an outside uptime check on `/api/v1/health`; `SENTRY_DSN` (above); the WordPress test site moved off the domain
(ADR-0009).
