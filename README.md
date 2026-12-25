# Kumpas

Kumpas (codename AGOVA) is a multi-tenant booking and scheduling SaaS for service businesses, starting with a pilot in Palawan, Philippines. Businesses publish bookable services, manage availability and reservations, and optionally collect payments through their own provider account.

The product and architecture are described in [docs/product/PRODUCT_BRIEF.md](docs/product/PRODUCT_BRIEF.md) and [docs/architecture/SAD.md](docs/architecture/SAD.md). Current status is in [docs/planning/PROGRESS.md](docs/planning/PROGRESS.md).

## Repository layout

```text
apps/
  api/          Express 5 REST API: authoritative business logic and data access
  web/          Next.js 16 dashboard and hosted public pages
packages/
  config/       Shared TypeScript and ESLint configuration
  db/           Prisma schema, migrations, and database client
  validation/   Shared Zod schemas: the API contract (ADR-0003)
docs/           Product, architecture, decisions (ADRs), planning
```

It is a pnpm + Turborepo monorepo (a modular monolith, [ADR-0001](docs/decisions/ADR-0001-modular-monolith.md)). Workspace packages ship TypeScript source; Next.js compiles them, and the API build bundles them.

## Prerequisites

- **Node.js 22** (22.13 or newer; see `.nvmrc`). With nvm: `nvm use`.
- **pnpm 10.14.0.** `corepack enable` installs the version pinned in `package.json`.
- **Docker** with Compose v2, for PostgreSQL and the optional container stack.

## Local setup

```bash
# 1. Install dependencies (also generates the Prisma client on first build/test).
pnpm install

# 2. Create your local environment file and set a password.
cp .env.example .env
#    Edit .env: replace "replace-with-a-local-password" in BOTH POSTGRES_PASSWORD and
#    DATABASE_URL. Use a URL-safe value, e.g. the output of: openssl rand -hex 16
#    Also replace BETTER_AUTH_SECRET with the output of: openssl rand -hex 32
#    (the API refuses to start with the placeholder).

# 3. Start PostgreSQL (localhost only) and wait until it is healthy.
pnpm db:up

# 4. Run the API and web app in watch mode.
pnpm dev
```

Then open:

- http://localhost:3000: web app
- http://localhost:3000/status: shows whether the web app can reach the API and the API can reach the database
- http://localhost:4000/api/v1/health: API liveness
- http://localhost:4000/api/v1/health/ready: API readiness (checks the database)

Stop with Ctrl+C, and stop PostgreSQL with `pnpm db:stop` (data is kept in a Docker volume).

### Creating an account

Sign-up is invite-only until an email provider is chosen ([ADR-0009](docs/decisions/ADR-0009-session-verification-same-origin-proxy.md)). An operator invites each user; the invitee gets an email with a link to set their password (valid for 72 hours):

```bash
pnpm --filter @agova/api user:create --email person@example.com --name "Person Name"
# Link expired? Send a new one:
pnpm --filter @agova/api user:create --resend --email person@example.com
# In the container stack: docker compose exec api node dist/create-user.js --email ... --name ...
```

After setting a password, the user signs in at http://localhost:3000/sign-in. Users can change their password on `/account`, and reset a forgotten one from the sign-in page. An account whose email is not verified cannot sign in; signing in with the correct password emails a verification link (invited users are verified when they set their password). Locally, all these emails go to `apps/api/.outbox/` unless `EMAIL_TRANSPORT=resend`.

### Signing in with Google (optional)

Google sign-in (ADR-0011) lets an invited or existing user sign in with the Google account that has the same email, if Google has verified that email. Only Gmail addresses and Google Workspace accounts are trusted; for other addresses, the user signs in with a password. It never creates accounts.

- An invited user can accept by choosing "Continue with Google" instead of setting a password; the invitation email and page say so. Connecting Google ends any open invitation or reset link for that user, and `--resend` then refuses.
- On `/account`, users connect or disconnect Google. Disconnecting needs a password as well and a sign-in within the last 24 hours. A Google-only user can add a password from the same page (an emailed link, like a reset).

To turn it on, create a Google OAuth client and set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in `.env`. The steps, troubleshooting, and what production needs are in [docs/google-sign-in.md](docs/google-sign-in.md).

### Environment variables

One `.env` at the repository root is used for local development; [.env.example](.env.example) documents every variable. Each app validates its own variables at startup and exits with a message naming the problem (never the value) if one is missing or invalid. Never commit `.env`.

| Variable | Used by | Purpose |
|---|---|---|
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `POSTGRES_PORT` | docker compose | Local PostgreSQL container |
| `DATABASE_URL` | packages/db, apps/api | PostgreSQL connection URL |
| `API_HOST`, `API_PORT` | apps/api | Listen address (default `127.0.0.1:4000`) |
| `CORS_ALLOWED_ORIGINS` | apps/api | Comma-separated origins allowed to call the API; no wildcards |
| `LOG_LEVEL` | apps/api | pino log level (default `info`) |
| `BETTER_AUTH_SECRET` | apps/api | Signs auth cookies; at least 32 random characters |
| `BETTER_AUTH_URL` | apps/api | Public origin of the web app (the browser reaches `/api/auth` through it, ADR-0009) |
| `EMAIL_TRANSPORT` | apps/api | `outbox` (default outside production: writes messages to `apps/api/.outbox/`) or `resend` (required in production) |
| `EMAIL_FROM` | apps/api | Sender, e.g. `Kumpas <no-reply@mail.example.com>`, on a domain verified in Resend |
| `RESEND_API_KEY` | apps/api | Resend API key with sending access only; required when the transport is `resend` |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | apps/api | Google OAuth web client (ADR-0011). Set both to offer "Continue with Google", or neither. The secret is never committed. |
| `PAYMENT_KEYS_SECRET` | apps/api | Encrypts businesses' PayMongo keys (ADR-0005; setup in [docs/paymongo.md](docs/paymongo.md)); at least 32 random characters. Unset: online payments are off. Changing it disconnects every business. |
| `SUPPORT_CONTACT_NAME`, `SUPPORT_CONTACT_EMAIL` | apps/api | Kumpas's support contact, named at the end of security emails (PayMongo and admin changes, ownership transfers; ADR-0005). Set both, or neither to leave the line out. |
| `WEBHOOK_BASE_URL` | apps/api | Public https origin PayMongo sends payment notifications to (default `BETTER_AUTH_URL`); required to be https in production when payments are on |
| `PAYMONGO_API_URL` | apps/api | Development and tests only: a stand-in for `https://api.paymongo.com`. Refused in production. |
| `API_INTERNAL_URL` | apps/web (server only) | Base URL the web server uses to reach the API |
| `IMAGE_STORAGE` | apps/api | `memory` (default locally: photos last until the API stops) or `r2`. In production, photo uploads are off until it is `r2` (ADR-0018). |
| `IMAGE_DISK_DIR` | apps/api | A folder to keep photos in instead of memory; used by staging on your Mac. Refused in production. |
| `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET` | apps/api | The R2 bucket and an API token for that bucket only; required with `r2`. The key is a secret. |
| `MEDIA_PUBLIC_URL` | apps/api, apps/web (also a web build argument) | The bucket's public origin, such as `https://media.example.com`; the web app allows images from it and resizes them |
| `CLOUDFLARE_ZONE_ID`, `CLOUDFLARE_PURGE_TOKEN` | apps/api | Clear a removed photo from Cloudflare's cache at once. Both or neither locally; required in production with `r2`. The token is a secret. |

### Photo storage on Cloudflare R2 (optional locally)

Locally, photos are kept in memory by default, so no account is needed; they are lost when the API restarts, while their records stay. To use R2, as production does (ADR-0018):

1. In Cloudflare, create an R2 bucket (for example `kumpas-media`). Under its settings, connect a custom domain on a zone in your account (for example `media.example.com`); leave the `r2.dev` address off.
2. Create an R2 API token with **Object Read & Write** on that bucket only. Copy the access key ID and secret into `.env` as `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY`, with the account ID as `R2_ACCOUNT_ID` and the bucket name as `R2_BUCKET`.
3. Set `MEDIA_PUBLIC_URL` to the custom domain's https origin, and `IMAGE_STORAGE=r2`.
4. Create a Cloudflare API token with only **Zone → Cache Purge → Purge** on that domain's zone. Set it as `CLOUDFLARE_PURGE_TOKEN`, and the zone's ID (on the zone's overview page) as `CLOUDFLARE_ZONE_ID`.
5. Restart `pnpm dev`: the web app reads `MEDIA_PUBLIC_URL` when it starts, and the API checks every setting and refuses to start if one is wrong (naming the setting, never its value).

Check it by adding a photo to a trip, opening it, then removing it: its address answers 404 straight away. For Docker, pass the same variables; the web image takes `MEDIA_PUBLIC_URL` as a build argument (`docker compose` does this).

## Commands

Run from the repository root.

| Command | What it does |
|---|---|
| `pnpm dev` | API (tsx watch) and web (next dev) together |
| `pnpm build` | Production builds of all apps |
| `pnpm lint` | ESLint in every workspace |
| `pnpm typecheck` | TypeScript in every workspace |
| `pnpm test` | Unit tests (no database needed) |
| `pnpm test:integration` | Integration tests against PostgreSQL (`pnpm db:up` first) |
| `pnpm test:e2e` | Browser tests, on a development machine only; needs Docker and Google Chrome. Builds and starts both apps with their own empty database and ports (3200, 4200, 4300, 5440), never reads `.env`, and can run beside `pnpm dev`. `E2E_SKIP_BUILD=1` reuses the last build |
| `pnpm format` / `pnpm format:check` | Prettier (Markdown is excluded) |
| `pnpm db:up` / `pnpm db:stop` | Start / stop local PostgreSQL |
| `pnpm db:generate` | Regenerate the Prisma client |
| `pnpm db:migrate` | Create and apply a migration in development (`prisma migrate dev`) |
| `pnpm --filter @agova/api user:create` | Invite a user by email (invite-only sign-up); `--resend` sends a new link |
| `pnpm --filter @agova/api org:create --name <name> --owner-email <email>` | Create an organization and its owner (ADR-0012); `--owner-name` invites an owner who has no account, `--timezone` defaults to `Asia/Manila`, its public booking page is `/b/<slug>`, with the slug made from the name (`-2`, `-3` and so on if taken) unless `--slug` gives one |
| `pnpm --filter @agova/api org:set-slug --organization <id> --slug <address>` | Change the organization's public booking page address (ADR-0004; only the operator changes it); `--clear` removes the page |
| `pnpm --filter @agova/api email:test --to <address>` | Send one test email through the configured transport (checks the Resend key and DNS) |
| `pnpm app:up` / `pnpm app:stop` | Build and run PostgreSQL, API, and web as containers / stop them |
| `pnpm staging:up [branch] [https address]` | Run a branch as staging at http://127.0.0.1:3100, beside `pnpm dev` ([below](#staging-on-your-mac)) |
| `pnpm staging:stop` / `pnpm staging:reset` | Stop staging and keep its data / delete its database, saved emails, photos and payment secret |

`pnpm app:up` uses the same ports (3000, 4000) as `pnpm dev`, so run one or the other. The API container runs in production mode, so it needs `EMAIL_FROM` and `RESEND_API_KEY` in `.env`. The containers are for local verification; production hosting is not decided yet (PD-007).

### Staging on your Mac

`pnpm staging:up feat/some-branch` builds the production images from that branch's last commit, applies its migrations to staging's own database, and starts it at http://127.0.0.1:3100. You don't need to switch branches or stop `pnpm dev`. Without a branch it uses the current checkout's last commit; uncommitted changes are never included. It needs only Docker and Node. A branch's first build can take about 10 minutes; after that, starting it again takes about a minute.

The first start adds made-up businesses, tours and bookings. Everyone's password is `staging-password`:

| Sign in as | Who |
|---|---|
| `owner@example.test` | Owner of Bacuit Bay Tours, public page `/b/bacuit-bay` |
| `staff@example.test` | Staff at the same business |
| `other-owner@example.test` | Owner of Honda Bay Boats, public page `/b/honda-bay` |

- **To rehearse a release:** `pnpm staging:reset`, `pnpm staging:up main`, then `pnpm staging:up <branch>`. The branch's migrations then run on a database that already holds bookings, as they will in production.
- **Going back to an older branch** needs `pnpm staging:reset` first, because migrations only go forward; `staging:up` says so and stops.
- **Emails** are saved as text files in `staging/.outbox/`, never sent.
- **Photos** are saved in `staging/.photos/`. A branch from before that setting keeps them in memory, so they are lost when it stops.
- **Off:** Google sign-in and R2, and online payments unless you give a tunnel's address (below).
- **Not covered:** nginx, HTTPS, the server's speed and email delivery. The [release checklist](deploy/RELEASE_CHECKLIST.md) still applies.

All its settings are made up and written in [staging/compose.yaml](staging/compose.yaml); it never reads `.env`, and only this computer can open it unless you start a tunnel.

**Online payments with PayMongo test keys.** PayMongo needs an https address it can reach, so the whole site opens at a tunnel:

1. Run `ngrok http 3100` and copy its https address.
2. Run `pnpm staging:up <branch> https://<address>`, and open staging at that address, on this computer too.
3. Sign in as `owner@example.test`, open **Payments** and connect your PayMongo **test** keys (`pk_test_…`, `sk_test_…`). Never live keys: staging does not refuse them, and they would take real money.
4. Give an instant service a deposit, then book it from `/b/bacuit-bay` and pay with a PayMongo test card. [docs/paymongo.md](docs/paymongo.md#3-what-to-check-with-real-test-keys) lists what to check.

If the tunnel's address changes, run step 2 with the new one and use "Replace keys". When you are done, stop the tunnel, as anyone with the address can open staging and its password is written here; then run `pnpm staging:up <branch>` without an address to turn payments off again.

## Continuous integration

GitHub Actions ([.github/workflows/ci.yml](.github/workflows/ci.yml)) runs on pull requests and pushes to `main`:

- **checks**: format, lint, typecheck, unit tests, build
- **database**: Prisma validate, migrate deploy, and integration tests against a PostgreSQL 18 service container
- **docker**: builds the API, web, migrate and backup images; on pushes to `main` it also publishes them to GitHub's container registry

## Deployment

The pilot runs on one VPS behind nginx ([ADR-0008](docs/decisions/ADR-0008-deployment-single-vps.md)). First setup, releases, rollback, backups and restores: [deploy/README.md](deploy/README.md).

## Working with Claude Code

This repository is set up for AI-assisted development with Claude Code. [CLAUDE.md](CLAUDE.md) holds the project rules; `.claude/` holds path-scoped rules, agents, and skills.

| Skill | Use it to |
|---|---|
| `/project-audit` | Inspect the repository and docs, and find gaps, without coding |
| `/plan-feature` | Turn a request into a bounded implementation plan |
| `/implement-feature` | Implement one approved task or vertical slice |
| `/review-changes` | Review the current diff for correctness, security, and tests |
| `/create-adr` | Record an architecture decision |
| `/session-close` | Summarize the session and update progress notes |

Read-only review agents: `product-planner`, `architecture-reviewer`, `database-reviewer`, `security-reviewer`, `code-reviewer`. Use them selectively.

Claude's instructions are guidance, not a safety mechanism. Git, tests, CI, permissions, and human review protect the repository. Never put real credentials in Markdown, code, or commits.
