# If the server is lost

For when the VPS is gone or can't be trusted: Hostinger lost it, the account is locked, or
someone broke in. Kumpas comes back on a new server from four things kept away from it:

| What | Where | Without it |
| --- | --- | --- |
| `.env.production` | The owner's password manager, as one note with the whole file | Every secret must be made again; above all, without `PAYMENT_KEYS_SECRET` every business reconnects PayMongo |
| The database | Hourly backups in the R2 backup bucket (deploy/README.md, "Backups and restore") | Bookings, accounts and settings are lost |
| Images | `ghcr.io/firemelon96/agova-*`, the last tag deployed (`deploys.log`, or the last progress entry) | Wait for CI to build one |
| The setup files | This folder in the repository | — |

Trip photos and logos are in their own R2 bucket and are not affected. Sign-in sessions are not in
the backups: everyone signs in again.

## Keep ready now

- [ ] `.env.production` in the password manager, current. Update the note whenever a value
      changes ([SECRETS.md](SECRETS.md)).
- [ ] The password manager's emergency kit or recovery code on paper, kept at home.
- [ ] Two-factor recovery codes for Hostinger, Cloudflare, GitHub, Resend, Sentry, Google Cloud,
      UptimeRobot and PayMongo, in the password manager.
- [ ] The pilot businesses' owners' contacts somewhere other than Kumpas (phone, Messenger).
- [ ] Monthly: a restore rehearsal (deploy/README.md, "Backups and restore").

## When it happens

Work inside tmux on the new server. Note the time at each step.

1. **Confirm.** The site and `https://getkumpas.com/api/v1/health/ready` are down (UptimeRobot
   alerts). Check Hostinger's panel and status page. A restart that brings it back is not this
   checklist. **If someone may have broken in**, don't log in to the old server again to "look":
   power it off from the panel and keep it for evidence, then follow the
   [breach steps](../docs/support-and-incidents.md) alongside this list.
2. **Tell the pilot businesses** (docs/support-and-incidents.md, "Tell the businesses"): Kumpas is
   down, take bookings by phone and write them down, you'll say when it's back.
3. **New server.** Any VPS with Ubuntu, Docker and nginx, close to the Philippines. Follow
   deploy/README.md "One-time setup" step 4 (server) with the files of this folder, and step 6
   (logs). Log in to the registry with a `read:packages` token (make a new one on GitHub if it
   isn't in the password manager).
4. **Put back `.env.production`** from the password manager into `/opt/kumpas`, mode 600, with
   `nano`. Set `KUMPAS_TAG` to the last tag deployed. **After a break-in:** keep the old values for
   now, except change the backup R2 keys first (step 7 changes the rest).
5. **Restore the database.** Start only `db`, then restore the latest backup (after a break-in, the
   latest from **before** it: `restore.sh list`) into `kumpas_restored`, as deploy/README.md says
   under "If the server is lost". Set `POSTGRES_DB=kumpas_restored`, run `migrate`, then `up -d`.
   Note the time of the backup used: bookings made after it are lost.
6. **Point the domain at it.** In Cloudflare DNS, change the `A` records of `getkumpas.com` and
   `www` to the new IP, **DNS only** (grey cloud). Then nginx and HTTPS: deploy/README.md
   "One-time setup" step 5 (certbot). Nothing else changes address: PayMongo webhooks, Resend,
   Google sign-in and UptimeRobot all use the domain.
   **Businesses' own domains** point at the old IP, which only their owners can change. Set
   `DOMAIN_TARGET_IP` to the new one, ask each owner to change the `A` record shown on their Domain
   tab (their Kumpas page works meanwhile), then `sudo ./domain.sh add <domain>` for each.
7. **After a break-in only:** give every secret a new value ([SECRETS.md](SECRETS.md), "If the
   server itself may be compromised"), one at a time, checking each. `PAYMENT_KEYS_SECRET` too,
   since it was on the old server: every business then reconnects PayMongo, so tell them.
8. **Check** as after a release ([RELEASE_CHECKLIST.md](RELEASE_CHECKLIST.md), "After, within 10 minutes"): health
   ready ok, sign in, a public trip page up to the guest details, Sentry quiet, UptimeRobot green,
   and `restore.sh list` shows a new hourly backup within the hour.
9. **Tell the businesses** it is back, the time of the backup used, and that bookings made between
   then and the outage must be entered again from their notes.
10. **Afterwards:** a progress entry (what happened, times, the backup used, what was lost), and
    the old VPS deleted once nothing more is needed from it.
