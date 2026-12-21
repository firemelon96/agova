# Production secrets: where they live and how to change them

Every production secret is in `/opt/kumpas/.env.production` on the server (mode 600), with a copy
of each in the owner's password manager. Nowhere else: not in the repository, chat, email or
screenshots. GitHub holds none of them; CI publishes images with its own short-lived token.
Keep the whole file as one note in the password manager and update it with every change: a new
server is built from it ([SERVER_LOST.md](SERVER_LOST.md)).

Change a secret when it may have leaked (the breach steps in
[docs/support-and-incidents.md](../docs/support-and-incidents.md) start here), when someone who
knew it leaves, or when it expires. Change one at a time, and check it before the next.

## How every change goes

1. Make the new value: `openssl rand -hex 24` (database passwords) or `openssl rand -base64 48`
   (other secrets), or create the new key or token at the provider. Save it in the password manager
   first, next to the old one.
2. On the server, edit `.env.production` with an editor (`nano`), not with `echo` or `sed`, so the
   value stays out of the shell's history. Never `cat` the file where others can see the screen.
3. Apply it: `./deploy.sh <live>`, inside tmux. `<live>` is the version running now (the last
   `<sha> deployed` line in `deploys.log`); it says "starting it again". It runs a backup and the
   migrate step and recreates every container whose settings changed, then checks health. If it
   stops before step 4, nothing changed. If it fails at step 4, there is no other version to go
   back to and the site may be down: put the old value back and run it again at once.
4. Check it as the table says.
5. Only then revoke the old key at the provider, and delete the old value from the password
   manager.

## The secrets

| Setting | Used by | What changing it does | Check after |
| --- | --- | --- | --- |
| `KUMPAS_APP_DB_PASSWORD` | the API's database login (`kumpas_app`) | The migrate step sets the new password, then the API restarts with it. A few seconds of failed requests are possible between the two. | Health ready answers ok |
| `KUMPAS_BACKUP_DB_PASSWORD` | the backups' database login (`kumpas_backup`) | Set by the migrate step, as above. | `docker compose --env-file .env.production logs --tail 20 backup` after the next hourly copy |
| `POSTGRES_PASSWORD` | the database owner, used only by the migrate step | **Change it in the database first** (below), then in the file, or the migrate step can't log in and the deploy stops at step 3. | `./deploy.sh <live>` passes step 3 |
| `BETTER_AUTH_SECRET` | sign-in sessions | **Everyone is signed out**, and email links already sent (verification, maybe password reset and invitations) may stop working: they can ask for new ones. Pick a quiet hour and tell the pilot businesses. | Sign in again |
| `PAYMENT_KEYS_SECRET` | encrypts the PayMongo keys businesses connect | **No re-encryption tool exists**: after a change, every connected PayMongo account is unreadable, and each business must connect it again. Change it only if it leaked, and tell those businesses first. If that ever has to happen with many businesses, build a re-encryption step first. Empty: online payments are off. | A test checkout on a business that reconnected |
| `RESEND_API_KEY` | sending email | Create a new sending key in Resend; the old one keeps working until revoked. | `docker compose --env-file .env.production exec api node dist/email-test.js --to <you>` |
| `GOOGLE_CLIENT_SECRET` | Google sign-in | Add a new secret to the OAuth client in Google Cloud; disable the old one after. Empty: Google sign-in is off. | Sign in with Google |
| `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | uploading trip photos | Create a new R2 token with the same rights on the photos bucket only; delete the old one after. | Upload a trip photo |
| `CLOUDFLARE_PURGE_TOKEN` | clearing Cloudflare's cache when a photo changes | New token with only Cache Purge on the zone. | Replace a trip photo; the new one shows |
| `BACKUP_R2_ACCESS_KEY_ID`, `BACKUP_R2_SECRET_ACCESS_KEY` | writing backups | New token with Object Read & Write on the backups bucket only. Bucket lock keeps recent copies safe even from a leaked token. | `docker compose --env-file .env.production run --rm backup restore.sh list` shows the copy the deploy just made |
| `SENTRY_DSN` | sending errors to Sentry | Low risk: it only allows sending events. Make a new client key in Sentry's project settings, then disable the old one. | Sentry shows the release's events |

Not in `.env.production`, and changed elsewhere:

- **The server's registry token** (`read:packages`, for pulling images): it expires; make a new one
  on GitHub and log in again as deploy/README.md shows (`docker login ghcr.io`, pasted at the
  prompt).
- **Accounts**: Hostinger, Cloudflare, GitHub, Resend, Sentry, Google Cloud, UptimeRobot and
  PayMongo each need a strong password and two-factor sign-in. If one may be compromised, change
  its password, end its other sessions, then change the secrets it could see.

### Changing `POSTGRES_PASSWORD`

In `/opt/kumpas`, with the new value ready in the password manager:

```bash
docker compose --env-file .env.production exec db psql -U kumpas -d kumpas -c '\password kumpas'
```

(`kumpas` is `POSTGRES_USER` and `POSTGRES_DB`, if they were left as the example has them.) Paste
the new value twice at the prompt, so it never appears on a command line. Then put it in
`.env.production` and run `./deploy.sh <live>`. Backups hold no passwords (logins are not part
of a dump), so older copies restore as before.

## If the server itself may be compromised

Changing secrets on a server someone else controls doesn't help. Build a new server from
deploy/README.md, restore the latest backup from before the break-in, give every secret in the
table a new value there (`PAYMENT_KEYS_SECRET` only if it was on the old server, which it was if
it was set), then move DNS.
