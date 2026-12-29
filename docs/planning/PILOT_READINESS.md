# Pilot readiness plan (roadmap phase 7)

- Status: In progress. Proposed 2026-12-12; D1 and D2 decided 2026-12-13 (ADR-0008); D3 decided
  2026-12-19 (Sentry); D5 decided 2026-12-20; D6 still needs the owner. The first deployment
  started 2026-12-14.
- Pilot scope (owner, 2026-12-25): tours only, on `main` as deployed (`8ad9331`, 2026-12-27). See "Before the
  first real booking" below.
- Leads to: ADR-0008 (deployment), accepted 2026-12-13 (D1, D2 decided).
- Sources: SAD §6, §15, §16, §17.1 and Appendix B; ADR-0005, ADR-0010, ADR-0011.

Phase 7's exit criterion is "a small controlled pilot can be supported operationally". The product
side is ready for that (phases 1 to 6). This plan covers what is still missing: somewhere to run
it, backups, monitoring, a staging copy, a privacy review and support procedures.

## Before the first real booking

Checked 2026-12-25 from outside the server. None of these needs new code.

- [ ] Terms and privacy policy: both live pages still say "Draft, not yet in effect" (D6). To do:
  - [ ] Owner: confirm the wording filled in on 2026-12-26 in the terms (operator, address, data on
        leaving, courts, contact). It is not committed or deployed until then.
  - [ ] Owner: `help@getkumpas.com` and `privacy@getkumpas.com` receive mail.
  - [ ] Lawyer: the liability limit, since the pilot is free (the one placeholder left in the terms).
  - [ ] Lawyer: whether "doing business as Kumpas" is fine before the DTI registration.
  - [ ] Lawyer: whether the courts of Puerto Princesa City are the right choice.
  - [ ] After the review: set both "Last updated" dates, remove the draft notice, and deploy.
- [ ] The legal review, and whether NPC registration applies (D6), before real guests' details are
      taken.
- [ ] PayMongo's answer on platform use. Until then, no live keys and no online deposits: staff
      record offline payments.
- [ ] The addresses in `CONTACT_EMAIL` and `SUPPORT_CONTACT_EMAIL` receive mail, and a request sent
      from `/request-access` arrives.
- [ ] A booking email to Gmail and to Outlook passes DMARC. The DNS records are in place (seen
      2026-12-25: DKIM for `mail.getkumpas.com`, DMARC `p=reject`).
- [ ] The Sentry monitor `kumpas-backup` shows a recent OK.
- [ ] Resend's open and click tracking are off (ADR-0009).
- [ ] The API's rate limits see each visitor's address through nginx and the web app (ADR-0008).
- [ ] Owner: record starting without a staging copy, which the exit criteria still ask for.

Can wait: a backup person, Google sign-in (not on the live sign-in page), encrypting backups
before upload (ADR-0008).

## Where we stand

| Area | Already in the code | Missing |
| --- | --- | --- |
| Containers | Dockerfiles for `web` and `api`; CI publishes the images; production runs them with Docker Compose behind the server's nginx with TLS, at getkumpas.com (ADR-0008, `deploy/`) | Staging (on hold, owner 2026-12-19); releases are deployed with one command on the server (`deploy/deploy.sh`), not from GitHub |
| Health | `GET /api/v1/health/ready` checks the database; a System status page; UptimeRobot checks it and the homepage every 5 minutes and alerts the owner (2026-12-19) | Nothing for the pilot |
| Background work | Hold expiry and the email outbox run inside the API and are safe with two API instances (row locks, claim leases) | Nothing for the pilot; no worker is needed |
| Email | Resend, with a retrying database outbox, sending from `mail.getkumpas.com` (2026-12-18) | Mail to the domain is routed by Cloudflare Email Routing (MX records seen 2026-12-20); `privacy@getkumpas.com` delivers (owner, 2026-12-20); still to confirm the contact and support addresses, and that sent mail passes DMARC (`p=reject`, strict alignment) |
| Logs | Structured JSON logs (pino), tokens and guest details kept out | Nothing for the pilot: 14 days, then deleted (2026-12-20); containers log to the server's journal, nginx's files rotate daily |
| Errors | Sentry from the API and the web server (`packages/error-reporting`), live in production since 2026-12-19: EU project, alert on new issues emails the owner (D3) | Nothing for the pilot |
| Backups | Hourly copies to a private R2 bucket with bucket lock, kept hourly 2 days, daily 14, weekly 56 (`deploy/backup`, since 2026-12-15) | Restore rehearsed and timed 2026-12-19 (about 6 s from R2); repeat monthly (SAD §16, Appendix B). Each backup checks in with a Sentry cron monitor, which alerts after two failed or missed hours (2026-12-21; deployed 2026-12-25, its first OK still to be seen in Sentry) |
| Staging | None | A copy to try releases on before production (SAD §15) |
| Secrets | Read from the environment and documented in `.env.example`; PayMongo keys encrypted with `PAYMENT_KEYS_SECRET` | Nothing for the pilot: kept in `.env.production` on the server and the owner's password manager; changing each one is in [deploy/SECRETS.md](../../deploy/SECRETS.md) (2026-12-20). `PAYMENT_KEYS_SECRET` has no re-encryption tool |
| Privacy | Privacy policy with the operator, privacy contact, processors and how long data is kept (D6, 2026-12-19); draft terms | The legal review (D6), whether NPC registration applies, and the terms' placeholders (operator name and address, data on leaving, liability cap, contact). Deleting a business's data is done by hand for the pilot |
| Payments | PayMongo verified with test keys | PayMongo's answer on a platform using a merchant's keys (ADR-0005) before live keys |

## Decisions needed

### D1. Hosting (PD-007)

**Decided 2026-12-13: option A** on the owner's existing VPS ([ADR-0008](../decisions/ADR-0008-deployment-single-vps.md)).

All options use the existing Dockerfiles, a region close to the Philippines (Singapore is the
usual choice) and HTTPS on Kumpas's own domain. Check current prices when choosing; none are
quoted here.

| Option | What it is | For | Against |
| --- | --- | --- | --- |
| A. One VPS, everything on it | Docker Compose with web, API and PostgreSQL, behind Nginx or Caddy (the SAD's baseline) | Cheapest; one place to look | Backups, disk, upgrades and restores are all ours; one machine down is everything down |
| B. VPS for the apps, managed PostgreSQL | Web and API on a VPS as in A; the database from a managed provider in the same region | The provider runs backups and point-in-time recovery for the data that matters most; apps stay simple | A second bill; the database must only accept the VPS |
| C. Managed app platform and managed PostgreSQL | A platform that runs containers from the repository, plus a managed database | Least to operate; deploys and TLS built in | Costs most as usage grows; tied more to one vendor |

Recommendation: **B**. The pilot's real risk is losing bookings and payment records, and a
managed database with point-in-time recovery removes most of it for a small team, while the apps
stay as cheap and portable as in A. Revisit when support load or uptime needs grow (SAD §15).

### D2. Recovery targets

**Decided 2026-12-13:** hourly backups off the server; RPO about 1 hour, RTO a few hours (ADR-0008).

How much data the business can lose (RPO) and how long Kumpas may be down (RTO) in the worst case.
Proposed for the pilot, not promised to customers: **RPO 1 hour** (managed point-in-time recovery,
or 24 hours with nightly copies only) and **RTO 4 hours**. Announce no uptime figure until
monitoring and support exist (SAD §6).

### D3. Error tracking

**Decided 2026-12-19 (owner: "do sentry"):** Sentry, EU region, errors only (no tracing, no
session replay), from the API and the Next.js server only, never the browser. Built on
`@sentry/core` alone in `packages/error-reporting` (@sentry/node and @sentry/nextjs bring
OpenTelemetry and import hooks the API's bundle cannot carry). Each event is rebuilt from an
allowlist before sending: error type, message with emails, phone numbers, tokens and queries
masked, stack frames, and tags; no request body, header, cookie, user, IP address or log field.
Reported: every API 500 (with request id, method and redacted path), every error-level log line
(its `event` name and message), a crash, and every Next.js request error (route pattern and
digest). Sentry is listed as a processor in the privacy policy. Setup: `deploy/README.md`, "Error
reporting (Sentry)".

### D4. Domain and email

**Done 2026-12-18 (owner):** Kumpas runs on `getkumpas.com` (kumpas.com is a premium domain at
about US$20,000), and email sends from `mail.getkumpas.com`. `www.getkumpas.com` and the old
`kumpas.palawanwebsolutions.com` redirect to it. The homepage, privacy policy and draft terms are
published there. Mail to the domain is routed by Cloudflare Email Routing; `privacy@getkumpas.com`
delivers (owner, 2026-12-20). Still open: the legal review (D6), then Google sign-in in production
(ADR-0011); confirming the addresses for `CONTACT_EMAIL` and `SUPPORT_CONTACT_EMAIL` receive mail;
and kumpas.ph, if it can be had.

### D5. Support

Who answers pilot businesses, through which channel, and in what hours. The support contact
shown in emails is already a setting (`SUPPORT_CONTACT_NAME`, `SUPPORT_CONTACT_EMAIL`).

**Decided 2026-12-20 (owner):** the owner answers, every day 8:00 to 20:00 Philippine time, by
email and Messenger or Viber; urgent problems get a first answer within 2 hours in those hours;
during an incident each pilot business's owner is messaged directly. Written up in
[docs/support-and-incidents.md](../support-and-incidents.md).

### D6. Privacy review

Have the privacy policy and terms reviewed for the Philippine Data Privacy Act before real guests'
details are taken, including whether registration with the National Privacy Commission applies.
Then decide how long guests' details are kept after a trip, and how a business or guest asks for
them to be removed (SAD §16). This plan is an engineering checklist, not legal advice.

**Started 2026-12-19 (owner decisions):** Kumpas is operated by the owner as an individual doing
business as Kumpas; privacy contact and data protection officer `privacy@getkumpas.com`; hosting
by Hostinger. Retention: accounts and businesses while in use; bookings as each business decides
while it uses Kumpas; a business's data, guests' details included, deleted within 30 days of it
leaving or asking (by hand for the pilot); backups expire within 8 weeks; server logs up to 14 days;
Sentry 30 days. The privacy policy says so, with the operator's name and address and the server's
location (Kuala Lumpur, Malaysia). Still open: the legal review, whether NPC registration applies,
and the terms' placeholders.

## Backups and restore

What must survive:

1. **The database**: every booking, payment, account and setting.
2. **`PAYMENT_KEYS_SECRET`**: without it, the PayMongo keys businesses connected cannot be read.
   Keep it apart from the database copies (a password manager the owner controls), so a leaked
   copy does not expose the keys.
3. **`BETTER_AUTH_SECRET`** and the other settings: kept the same way. Losing the auth secret
   signs everyone out; it does not lose data.

Built instead (option A, ADR-0008): hourly copies to a private R2 bucket, as in the table
above and `deploy/README.md`. The routine below was proposed for option B and is kept for
reference; its restore drill still applies.

Proposed routine (with option B):

- The provider's automated backups and point-in-time recovery, kept at least 7 days.
- A nightly encrypted copy (`pg_dump`) to storage at a different provider, kept 14 days, plus
  weekly copies kept 8 weeks.
- A restore drill before the pilot starts, then monthly: restore into a scratch database, start
  the API against it, check the health endpoint and a recent booking. Write down how long it took.
- A short runbook: where the copies are, who can reach them, and the restore steps.

## Monitoring

- **Uptime**: an outside check every few minutes on `/api/v1/health` and on one public business
  page, alerting the owner by email or phone.
- **Errors**: D3's error tracking, alerting on new errors.
- **Worth an alert as well**: payment webhooks refused or failing, emails given up after their
  retries, the database health check failing. Emails given up and failed booking emails are
  logged as errors, so they reach Sentry; deploy/README.md (Sentry, step 5) has the alert rules
  that keep repeats alerting (2026-12-20).
- **Logs**: kept 14 days, then deleted (owner decision 2026-12-20): the containers' logs in the
  server's systemd journal, nginx's access logs by logrotate (deploy/README.md, one-time setup).
- **Disk and memory** of the VPS, alerting before the disk fills.

## Staging

A second copy on the same VPS (or a smaller one), with its own database, PayMongo test keys and
email to the outbox or a test address, never to real businesses. Each release goes there first
and the main booking paths are tried before production (SAD §17.1).

## Work plan

Small steps, in order. "Owner" steps are decisions or accounts only the owner can make.

1. Done (2026-12-20): D1 to D5 decided and D6 started (2026-12-19). What is still
   open in D6 is listed under D6 above.
2. Done (2026-12-13): ADR-0008 from D1 and D2.
3. Done (2026-12-13): the deployment guide, `deploy/README.md`.
4. Done in part (2026-12-13): nginx with TLS, migrations as a one-off `migrate` container, and CI
   publishing the images, only for commits that pass the checks and database tests (2026-12-19).
   Releases are deployed with one command on the server, `./deploy.sh <tag>` (2026-12-19):
   backup, migrations, start, health check, and the previous version again if it fails. Not
   built: deploying from GitHub (it would need a server key in GitHub's secrets).
5. Done in part: hourly backups to R2 are built, and the first deployment is up (2026-12-15).
   First restore drill done 2026-12-19 (progress entry 72); repeat monthly. To do: the checks
   after the first deployment (ADR-0008).
6. Error tracking done (D3, 2026-12-19): live in production, alerting the owner on new issues.
   Uptime checks done (owner, 2026-12-19: UptimeRobot on `/api/v1/health/ready` and the
   homepage).
7. Engineering: staging (on hold, owner decision 2026-12-19). Release checklist done (2026-12-20):
   [deploy/RELEASE_CHECKLIST.md](../../deploy/RELEASE_CHECKLIST.md).
8. Owner: privacy review (D6); engineering then builds what it asks for, such as deleting a
   guest's details.
9. Owner and engineering: support and incident runbook: how a problem is reported, who looks, how
   businesses are told. Drafted 2026-12-20 ([docs/support-and-incidents.md](../support-and-incidents.md));
   still open: the support address confirmed delivering, a backup person, and the breach steps
   reviewed in D6.

## Exit criteria

From the SAD (§17.1 and Appendix B):

- [x] Production runs on Kumpas's domain over HTTPS, deployed after CI: images only for green
      commits, then `./deploy.sh <tag>` on the server (owner decision 2026-12-19, in place of a
      deploy job). DNS only at Cloudflare, so nginx sees visitors' addresses (2026-12-19).
- [x] Backups are automated and off-server, and a restore has been rehearsed and timed
      (2026-12-19: about 6 s, progress entry 72).
- [x] Error tracking and uptime checks alert the owner (Sentry and UptimeRobot, 2026-12-19).
- [ ] A staging copy exists and the main booking paths pass there before each release.
- [ ] The privacy policy and terms are reviewed and published.
- [ ] Support contact and incident steps exist. (Written 2026-12-20,
      [support-and-incidents.md](../support-and-incidents.md); open: the support address confirmed
      delivering and a backup person.)
- [ ] PayMongo has confirmed platform use before any live keys are connected.
