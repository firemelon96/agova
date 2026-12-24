# ADR-0008: Pilot deployment on one VPS behind the existing nginx

- Status: Accepted
- Date: 2026-12-13
- Decision owner: Product owner

## Context

The pilot needs somewhere to run (PD-007, PILOT_READINESS D1) and agreed recovery targets (D2).
The owner already runs a Hostinger KVM 1 VPS (about 1 vCPU, 4 GB memory, 50 GB disk) in
Malaysia, with an nginx that serves other sites and holds host ports 3000, 3001, 3002, 3004,
4000 and 4001. PILOT_READINESS recommended option B (managed PostgreSQL); the owner chose
option A on the existing server, accepting the recovery targets below.

## Decision drivers

- Lowest cost during a free pilot; reuse the server already paid for.
- Do not lose bookings or payment records beyond an agreed window.
- Do not disturb the sites already on the server.
- Releases that are repeatable and can be rolled back.

## Options considered

PILOT_READINESS D1: A (one VPS, everything on it), B (VPS plus managed PostgreSQL), C (managed
platform and database). See that document for benefits and trade-offs.

## Decision

Owner decisions, 2026-12-13:

1. **Option A** on the existing Hostinger KVM 1 VPS in Malaysia: web, API and PostgreSQL 18 in
   one Docker Compose project (`deploy/compose.yml`).
2. **A subdomain for now** (on palawanwebsolutions.com, ADR-0009); Kumpas's own domain later
   (PILOT_READINESS D4). Changing it means changing `PUBLIC_ORIGIN`, DNS and the certificate.
   **Moved 2026-12-18 (owner):** Kumpas runs on `getkumpas.com` (kumpas.com is a premium domain at about US$20,000). `www.getkumpas.com` and `kumpas.palawanwebsolutions.com` redirect to it (301); the old subdomain keeps its own certificate for the redirect.
3. **The existing nginx**, installed on the host (not in a container; confirmed by the owner
   2026-12-13), proxies to the web app on `127.0.0.1:3100` (`KUMPAS_WEB_PORT`), clear
   of the ports in use. The API publishes no port: the web app reaches it on the Compose network
   (ADR-0009's same-origin proxy). The database listens on `127.0.0.1:5433` only, for a desktop
   client through an SSH tunnel. nginx config: `deploy/nginx/kumpas.conf`.
   The server runs nginx 1.24.0
   (checked 2026-12-14), so the config turns on HTTP/2 with `listen 443 ssl http2;`; `http2 on;`
   needs 1.25.1.
4. **Hourly backups to a private Cloudflare R2 bucket**, separate from the photo bucket and with
   its own token: `pg_dump` every hour, kept 48 hours; daily copies kept 14 days; weekly kept 8
   weeks. Restores go into a new database, never over the live one; rehearsals restore into a
   temporary PostgreSQL inside a one-off container. Backups leave out the rows of sign-in
   sessions and one-time email links, so a copied backup lets no one in. Bucket lock rules keep
   recent copies from being deleted, even with the server's token.
5. **Recovery targets for the pilot** (not promised to customers): RPO about 1 hour, RTO a few
   hours (a new server, the stack, the latest dump). No uptime figure is announced.
6. **Images built by CI**, not on the server: on each push to `main`, GitHub Actions pushes
   `ghcr.io/firemelon96/agova-{api,web,migrate,backup}` tagged with the short commit SHA and
   `main`, for linux/amd64. Migrations run from the `migrate` image before the new version
   starts. Rollback is the previous SHA tag (migrations only move forward, so a rollback across
   a migration needs care).
7. **Least privilege inside the stack** (security review, 2026-12-13): the API connects as
   `kumpas_app` (table rows only) and the backups as `kumpas_backup` (read only); only `migrate`
   uses the owner. The web app is on a network without the database.

## Consequences

### Positive

- No new monthly cost; one place to look.
- The server only pulls and runs images: no build tools or source on it.
- Backups leave the server every hour and a restore is a scripted, rehearsable step.

### Negative / trade-offs

- Up to an hour of bookings can be lost if the disk is lost; managed point-in-time recovery
  (option B) would cut that to minutes.
- Backups, upgrades, disk space and restores are ours to run.
- Kumpas shares 1 vCPU and 4 GB with the other sites; memory limits are set per container.

### Risks

- One machine down is everything down. Mitigated by an outside uptime check (D6) and a rehearsed
  restore.

## Follow-up actions

- [x] `deploy/`: compose file, production settings template, nginx config, backup image and
      deployment guide; CI publishes the images.
- [x] Owner (2026-12-14): private backup bucket with lock rules, GHCR packages published and
      private, repository variable `MEDIA_PUBLIC_URL`, Resend tracking off.
- [x] Owner: subdomain DNS record.
- [x] First deployment (2026-12-15, owner-confirmed; images `c336d81`).
- [x] The first restore drill, timed (PILOT_READINESS step 5). Done (2026-12-19): about 6 s.
- [ ] Record the first deployment's checks: health and `ps`, the backup log, a test booking's
      email from the business's name.
- [x] Uptime checks and error tracking (D3, D6). Done (2026-12-19): UptimeRobot and Sentry.
- [ ] Check that the API's rate limits see each visitor's address through nginx and the web
      app's proxy (ADR-0009).
- [ ] Decide whether to encrypt backups before upload (they hold guests' details and password
      hashes; the bucket is private).
- [ ] Revisit option B when the pilot grows or the RPO is too loose (SAD §15).

## References

- SAD §15, §16, §22; PILOT_READINESS D1, D2
- ADR-0009 (same-origin proxy, forwarded headers), ADR-0018 (R2)
- `deploy/README.md`
