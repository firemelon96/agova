# AGOVA Project Progress

Update this file only when meaningful project progress occurs.

## Current phase

- Phase 0 (product validation and decisions): open. Product decisions below are unresolved.
- Phase 1 (repository foundation): implemented and verified locally (2026-12-05). The owner approved starting it before Phase 0 exits. Exit criteria met; GitHub Actions CI is green on `main` (owner-confirmed, 2026-12-06).
- Phase 2 (identity and tenancy): ADR-0007 session-verification spike complete; ADR-0009 accepted and the spike merged into `main` (2026-12-06). ADR-0010 (account lifecycle over email) fully implemented in four slices (2026-12-06). UI foundation done (2026-12-06): Electric Blue brand tokens, Inter and Space Grotesk, Tailwind CSS v4 + shadcn/ui, restyled auth and account pages, a development-only `/design-system` preview, and [design-system.md](../design-system.md). Forms moved to React Hook Form + Zod (2026-12-06): shared form schemas in `packages/validation`, a `FormField` on shadcn's `Field`, and every auth form posts with `method="post"` so an early submit cannot put a password in the URL. ADR-0011 (Google sign-in for invited users) accepted (2026-12-06); done for development (2026-12-06): invitees and existing users sign in with Google, Connected accounts on `/account`, only Gmail and Google Workspace accounts trusted, setup guide in [google-sign-in.md](../google-sign-in.md), checked against real Google. Production needs AGOVA's domain, homepage and privacy policy first. PD-010 decided (2026-12-06): owner/admin/staff, one transferable owner, operator-created organizations ([ADR-0012](../decisions/ADR-0012-organization-roles.md)). Security groundwork before tenancy done (2026-12-06): the API refuses the placeholder auth secret (M3) and refuses cross-site writes to `/api/v1` (M4). Organizations step 1 done (2026-12-06): `organization` and `membership` tables (one owner per organization enforced by the database), `org:create` operator command, read-only `/api/v1/organizations` routes with 404 for non-members, organizations on `/account`, and `/o/<id>` with an organization switcher. Built as AGOVA's own models, not Better Auth's organization plugin (owner decision, ADR-0012). Step 2a done (2026-12-06): member API under `/api/v1/organizations/:id/members` (list, add, change role, remove or leave, resend invitation); existing accounts are added at once with an email, new people get the invitation email naming the organization, 20 additions per person per hour (owner decisions, ADR-0012). Step 2b done (2026-12-06): members page at `/o/<id>/members` for owners and admins (add, change role, remove, resend invitation) and "Leave organization" for admins and staff; buttons follow the permissions the API returns. Step 3a done (2026-12-06): ownership transfer API at `/api/v1/organizations/:id/ownership` (owner only, to an active member, sign-in within 15 minutes, one transaction; the former owner becomes an admin; both are emailed; owner decisions, ADR-0012). Step 3b done (2026-12-06): "Make owner" on the members page with a typed confirmation and a sign-in-again path. Organizations (ADR-0012 steps 1–3) are complete. Review L2 fixed (2026-12-06): sessions now end 7 days after last use, because the daily refresh reaches the browser (owner decision, ADR-0009). Review L3 fixed (2026-12-06): security headers and an enforced, nonce-based Content Security Policy on every page; inline styles allowed for Radix dialogs (owner decisions, ADR-0009). The security review backlog from the ADR-0007 spike is now closed. Person names capped (2026-12-06): 1–100 characters on one line, checked by the shared schema, Better Auth's user hooks and a database check; Better Auth's `/update-user` closed until a profile page exists (owner decisions, ADR-0012). The owner approved this work before Phase 0 exits.

## Confirmed direction

- Brand working name: AGOVA.
- Product: multi-tenant booking and scheduling SaaS.
- Launch validation geography: Palawan, Philippines.
- Growth ambition: Philippines and potentially international.
- Architecture direction: modular monolith, TypeScript, Turborepo.
- Claude Code is the intended AI-assisted coding environment.
- SAD v1.1 approved as the architecture baseline; its open decisions remain open (2026-12-05).
- API contract: shared Zod schemas; OpenAPI/Orval deferred (2026-12-05).
- Canonical roadmap: phases 0–8 in IMPLEMENTATION_ROADMAP.md (2026-12-05).
- ADR-0001, 0002, 0003, 0007 accepted (2026-12-05).
- ADR-0009 accepted (2026-12-06): Better Auth in the API, reached through a same-origin proxy in the web app; invite-only sign-up until an email provider exists.
- ADR-0010 slice 1 done (2026-12-06): `packages/notifications` (Resend, memory, outbox), email settings, `email:test` command (owner's test email arrived), request-log redaction of tokens (L4).
- ADR-0010 slice 2 done (2026-12-06): password reset (`/forgot-password`, `/reset-password`, sessions revoked on reset) and change password on `/account`.
- ADR-0010 slice 3 done (2026-12-06): email invitations replace temporary passwords (`user:create` emails a 72-hour link, owner decision; `--resend`); setting a password through any reset or invitation link marks the email verified.
- ADR-0010 slice 4 done (2026-12-06): email verification required to sign in; a correct-password sign-in emails the link; `/send-verification-email` disabled (owner decision). ADR-0010 is fully implemented.
- Email provider: Resend, sending from `mail.palawanwebsolution.com`, a temporary subdomain the owner has configured; AGOVA's own domain will replace it (owner decision, 2026-12-06).
- ADR-0010 (account lifecycle) accepted (2026-12-06). Owner decisions: email invitations instead of temporary passwords, and invite-only sign-up for the pilot (2026-12-06).
- PD-010 organization roles decided (2026-12-06): ADR-0012 accepted.
- PD-001 pilot segment decided (2026-12-06): small and mid-sized Palawan tour and activity operators (island hopping, dive trips, scheduled transfers); other segments after the pilot (owner decision).
- PD-002 first booking model decided (2026-12-06): capacity-based departures, priced per person; ADR-0004 accepted. Pilot interview guide drafted ([pilot-interview-guide.md](../product/pilot-interview-guide.md)).
- First-release booking scope, PD-003 and PD-004 decided from market defaults (2026-12-06, owner decision; ADR-0004): private option, adult/child/infant prices, fees included or paid on the day, staff bookings with source, instant confirmation with "on request" per service, staff-recorded offline payments. Shared boats and vans after the gateway slice. Interviews will revise.
- Booking route and online payment decided (2026-12-06, owner decisions; ADR-0004): slice 1 catalog, departures, staff bookings, recorded payments; slice 2 public booking page; slice 3 gateway payments with a deposit per service (1–100%) and 15-minute holds; "on request" bookings approved within 24 hours. PD-003 and PD-004 updated.
- Booking slice 1, part 1 done (2026-12-06): catalog API under `/api/v1/organizations/:id/services` (every member reads; owners and admins create, edit, publish, archive and replace fees), organization currency (`org:create --currency`, PHP by default), prices in centavos with database checks.
- Booking slice 1, part 2 done (2026-12-06): services pages at `/o/<id>/services` (list, create, edit, fees, publish, archive for owners and admins; read-only for staff), a Services tab, currency on the overview. Checked in headless Chrome, desktop and mobile, with no CSP violations.
- Booking slice 1, part 3 done (2026-12-06): departures API under `/api/v1/organizations/:id/departures` (schedules in the organization's timezone, stored in UTC; list by local date; capacity, cancel and delete for owners and admins; staff read). Database checks keep seats taken between 0 and the capacity.
- Booking slice 1, part 4 done (2026-12-06): departures web pages: a schedule form on each service page and a Departures tab listing departures by date with seats left; owners and admins change seats, cancel and delete; staff read.
- Booking slice 1, part 5 done (2026-12-06): bookings API under `/api/v1/organizations/:id/bookings` (staff bookings confirmed at once, price kept as sold, overrides with a reason, private trips, cancel with a reason, completed and no-show after the start) and `packages/booking` for prices. Seats are taken and given back in the same transaction by a guarded update; concurrency tests cover the last seats.
- Booking slice 1, part 6 done (2026-12-06): recorded payments under `/api/v1/organizations/:id/bookings/:bookingId/payments` (staff record; owners and admins refund and void, `payments:adjust`). Each booking shows what is due, paid, refunded and its balance; refunds never exceed what was paid.
- Booking slice 1, part 7 done (2026-12-06): bookings and payments web pages (a Bookings tab with the day's manifest by departure, a new-booking form with the live total, a booking page with payments, refunds, voids, cancelling, attendance and history). Checked in headless Chrome, desktop and mobile, with no CSP violations. Slice 1 is complete (ADR-0004).
- Booking slice 2 planned (2026-12-07, owner decisions; ADR-0004): public page at `/b/<slug>`; "on request" services not bookable online until slice 3; operator-set slug; view-only guest booking link; online booking closes at the start. Part 1 done (2026-12-07): organization slug with a database check and reserved words, `org:create --slug` and `org:set-slug`, and the `ONLINE` booking source (not selectable by staff). Part 2 done (2026-12-07): public read API by slug (`/api/v1/public/organizations/:slug` and its departures), published services only, seats left, 120 reads a minute per client IP. Part 3 done (2026-12-07): guest booking API (instant published services only, no private trips until slice 3 (owner decision), `ONLINE`, no override, same seat transaction as staff), a signed view-only booking link (key derived from `BETTER_AUTH_SECRET`), and lookup by reference plus phone or email, rate-limited. Part 4 done (2026-12-07): public web pages at `/b/<slug>` (trips, departures by week, guest booking form with the live total, booking link page, find my booking), the public address on the staff overview; checked in headless Chrome, desktop and mobile. Part 5 done (2026-12-07): slice 2 is complete; known gaps for the pilot (free bookings can hoard seats, no emails to the business or guest, in-memory rate limits, links not revocable one by one) are listed in ADR-0004. Address from the name done (2026-12-07, owner decision): `org:create` makes the public address from the organization's name (`-2`, `-3` when taken), a migration filled in existing organizations, only the operator changes it, and every member can open, copy and share the full address from the overview. New online booking email done (2026-12-07, owner decisions): the owner and admins (verified addresses only) get a plain-text email with the trip, time, party, guest name and phone, and a link to the booking; best effort after the guest's answer, not yet a durable queue. Bookings month calendar done (2026-12-07, owner decisions): a Day | Month toggle on the Bookings page; Month shows each booking as an event on its day (time, guest, party, status colour, online mark) linking to the booking, up to three a day then "+N more", weeks from Sunday, cancelled and expired hidden unless "Show cancelled"; phones show a count per day. No API change (the existing list, 1,000 bookings at most per view).
- Booking slice 3 planned (2026-12-07, owner decisions; [ADR-0005](../decisions/ADR-0005-payments-paymongo-business-accounts.md)): PayMongo first (PD-005) on each business's own account, connected by its owner with keys stored encrypted (PD-006); deposits per service; 15-minute holds released inside the API (PostgreSQL, no Redis); verified, once-only webhooks. Part 1 done (2026-12-07): migration `20261207150000_paymongo_gateway` (service deposit, booking deposit amount, gateway payment attempts, `organization_gateway`, `webhook_event`, database checks), shared contracts (`PAYMONGO`, `CARD`, payments not made yet have no method or time). Part 2 done (2026-12-07): `packages/payments` (provider-neutral contract, PayMongo adapter, key encryption) and the owner-only gateway settings API (recent sign-in, rate limit, keys checked with PayMongo, webhook registered, keys stored encrypted; new `PAYMENT_KEYS_SECRET` and `WEBHOOK_BASE_URL` settings, payments off without the first). Part 3 done (2026-12-07): deposit per service (1–100%) in the services API, form and details; the public page shows it; services with a deposit are not bookable online until checkout opens (part 4), and guests are asked to contact the business. Part 4 done (2026-12-07): guest checkout API: the PayMongo Checkout Session opens first, then the `PENDING` booking with a 15-minute hold and its pending gateway payment are saved together; nothing is held while PayMongo is down; the deposit is checked again under the service lock; deposit services are bookable online only with a connected account in pesos. Part 5 done (2026-12-07): PayMongo webhooks at `/api/v1/webhooks/paymongo/<organizationId>` (signature on the raw body with the organization's own secret, both of PayMongo's documented forms, events stored once, amount, currency and test/live checked, the booking confirmed in the same transaction as its payment; a late payment takes the seats again if free, otherwise the money shows as owed back); the "New online booking" email is now sent on confirmation; checked through the web proxy. Old timestamps are not refused (the stored event id, once per organization, is the replay guard), a change recorded in ADR-0005; migration `20261207180000_webhook_event_per_organization`. Part 6 done (2026-12-07): deposit holds expire every minute inside the API (no Redis): each ended hold is locked (`FOR UPDATE SKIP LOCKED`), its checkout closed at PayMongo first, and a checkout PayMongo reports paid confirms the booking as its webhook would (the backstop for missing webhooks); only then do the seats go back. PayMongo unreachable keeps the hold; no way to ask (disconnected, revoked keys) releases it and logs an error. Checkouts of cancelled attempts are closed too. Checked in the built server. Part 7 done (2026-12-07): web pages: the guest form shows the deposit and sends the guest to PayMongo (back returns to their booking link); the booking link shows the hold, a Pay deposit button, "confirming" while PayMongo's webhook is on its way (it refreshes itself), paid, expired or refund due; a Payments page for the owner (connect, replace, disconnect PayMongo; test mode marked); staff see pending holds and online payments. Checked in headless Chrome, desktop and mobile. Part 8 done (2026-12-07): docs; slice 3 is complete. Setup guide in [paymongo.md](../paymongo.md); ADR-0004 and the ADR-0009 production checklist updated. Before real money: verify with PayMongo test keys, confirm PayMongo's platform terms, decide on repeated unpaid holds, choose hosting (PD-007). First run with real test keys done (2026-12-07, owner, ngrok): three deposits paid (card, QR Ph) and confirmed by verified webhooks. Fixed from it: a paid event without its payment now makes the webhook ask PayMongo at once (it had waited 12 minutes for the hold sweep), and QR Ph is its own payment method (migration `20261207220000_payment_method_qrph`).
- Stay on ESLint 9 until the eslint-config-next plugins support ESLint 10, even though ESLint 9 is end-of-life (owner decision, 2026-12-05).
- Keep `apps/web/AGENTS.md`, the agent-rules file Next.js 16.5 generates and maintains during `next dev` (owner decision, 2026-12-06). CLAUDE.md still takes precedence for project rules.

## Open decisions

- Hosting/deployment choice (PD-007).
- SaaS pricing and pilot success criteria (PD-008, PD-011).

## Completed

- Initial Product Development Plan and SAD v1.0 drafted.
- Repository initialized with the Claude Code starter kit (2026-12-05).
- SAD converted to Markdown (`docs/architecture/SAD.md`) and document conflicts resolved (2026-12-05).
- ADR-0001, 0002, 0003, 0007 drafted and accepted (2026-12-05).
- Phase 1 repository foundation (2026-12-05):
  - pnpm + Turborepo workspace, shared TypeScript/ESLint/Prettier config.
  - Local PostgreSQL 18 (docker compose, localhost only) and `packages/db` (Prisma 7, no models yet).
  - `packages/validation` with the error envelope and health contracts.
  - `apps/api`: env validation, pino logging with redaction, Helmet, CORS allowlist, standard errors, health and readiness endpoints.
  - `apps/web`: env validation, placeholder home page, `/status` page using the shared contract.
  - Dockerfiles for API and web, and a compose `app` profile.
  - GitHub Actions CI (checks, database, docker).
  - README local-setup guide.

## ADR-0007 spike (merged 2026-12-06)

Done (commits on the branch):
- `packages/auth` (Better Auth 1.7.29, Prisma adapter, email/password, telemetry off, origin checks forced on).
- First migration `auth_core` (user, session, account, verification; timestamptz), applied to the local DB only.
- API: Better Auth mounted at `/api/auth/*splat`; `requireSession` (DB lookup per request); `GET /api/v1/me`; env `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`.
- Web: `src/proxy.ts` rewrites `/api/auth/*` and `/api/v1/*` to the API at runtime; `/sign-in`, `/account`, sign-out.
- ADR-0009: same-origin proxy design, cookie/CORS/CSRF posture, local origins, production checklist.
- Security review completed (security-reviewer agent). H1 confirmed by test; L1 (path traversal) did not reproduce.
- H1 + M1: rate limiting enabled in every environment (memory storage), client IP header pinned to `X-Forwarded-For`; tests for 429, per-IP buckets, and a forged chain. The remaining H1 fix is at the edge (ADR-0009 checklist).
- Invite-only sign-up: `disableSignUp: true`; `createCredentialUser` in `packages/auth`; operator command `pnpm --filter @agova/api user:create` (`node dist/create-user.js` in the image); sign-up toggle removed from `/sign-in`.
- ADR-0009 updated with the review table, the invite-only decision, the edge requirements, and the deferred findings.

Owner decisions on the review (2026-12-06):
- Fix on the branch before merging: H1 (rate-limit IP spoofing via `X-Forwarded-For`) and M1 (rate limiting off outside production, untested).
- Sign-up becomes **invite-only** until an email provider exists (M2). Better Auth `disableSignUp` also blocks server-side sign-up, so operator account creation must use `auth.$context` (`internalAdapter.createUser` + `linkAccount` with `providerId: 'credential'`, as Better Auth's own sign-up does).
- Defer to the ADR-0009 checklist / Phase 2 backlog: M3 (reject the placeholder secret), M4 (Origin/CSRF middleware for `/api/v1` write routes, before the first one), L2 (refreshed session cookie not forwarded by `requireSession`), L3 (web security headers / CSP), L4 (redact query strings from logs before email flows). M3 and M4 done (2026-12-06); L4 done in ADR-0010 slice 1. L2 and L3 remain.

Remaining:
1. Done in ADR-0010 slice 2: a change-password screen.

## Phase 1 exit check (2026-12-05)

| Criterion | Status | Evidence |
|---|---|---|
| Clean install and build | Met | `pnpm install --frozen-lockfile`, format, lint, typecheck, test, build all pass in a clean copy without `.env` |
| Lint, typecheck, test at the root | Met | All pass; 30 unit tests, 2 integration tests |
| Local PostgreSQL | Met | `pnpm db:up`, healthy, bound to 127.0.0.1 |
| `pnpm dev` runs web and API | Met | Both served; `/status` reports Ready / OK |
| Health and readiness | Met | 200 when the DB is up; 503 / "Not ready" when it is stopped |
| Env validation | Met | API and web exit with code 1 and name the variable, never the value |
| Structured logging with redaction | Met | Unit test plus a manual run |
| Security baseline | Met | Helmet headers, CORS allowlist, 100 KB body limit, no stack traces in errors |
| Web uses the shared contract | Met | `/status` validates the readiness response with `@agova/validation` |
| CI | Met | GitHub Actions green on `main` (2026-12-06) |
| Documented local setup | Met | README; `.env.example` contains placeholders only |

## Technical constraints to remember

- Node 22.14 is the local version. Prisma 8, tsup 9, and tsdown need Node 22.18 or newer, so Prisma is pinned to 7.10.1 and tsup to 8.5.1.
- TypeScript is pinned to 6.0.x: typescript-eslint and eslint-config-next require TypeScript below 6.1.
- The API production build bundles every dependency (tsup `noExternal`). Otherwise @prisma/client's optional peers (the Prisma CLI and Studio) end up in the image. A dependency that cannot be bundled must be added to tsup's `external` list and copied into the image.
- Turborepo strict env mode: environment variables a task reads from CI must be declared in `turbo.json` (for example `DATABASE_URL` for `test:integration`).

## Next recommended task

1. Owner: buy AGOVA's own domain and move email sending to it (ADR-0010 follow-up). Publish a homepage and privacy policy on it; Google sign-in needs both before production (ADR-0011).
2. Owner: try slices 1 and 2 with a pilot operator: create their organization (its address comes from the name), share the link from its overview, and check that the owner and admins receive the "New online booking" emails. In parallel, interview pilot operators to check the market defaults. Before real payments: confirm with PayMongo that a platform may use a merchant's keys (ADR-0005), and choose hosting (PD-007), since webhooks need a public HTTPS address.
3. Finish verifying slice 3 with PayMongo test keys on `pnpm dev`, following [paymongo.md](../paymongo.md): paid webhooks, a retried late webhook, the hold sweep confirming, expiry (2026-12-07), Back on PayMongo's page and a failed QR Ph payment (2026-12-08) are verified; left: paying on a phone (needs the app's address set to the tunnel, declined so far). Owner decisions built (ADR-0005, ADR-0012): unpaid holds take at most half of a departure's seats; live PayMongo keys only in production; owner and admins emailed on PayMongo changes, with a durable record (migration `20261208100000_gateway_change`); the new owner told after a transfer that the account is someone else's; disconnecting PayMongo needs a recent sign-in; removing or demoting an admin needs a recent sign-in and emails the admin; security warning emails saved with the change and retried for 24 hours (migration `20261208120000_email_outbox`); a 1-hour cooldown for the same phone or email after a hold ends unpaid; the public page shows how many seats can be booked online when unpaid holds limit it (all 2026-12-08). Still open for an owner decision (ADR-0005): holds kept past their end (PayMongo unreachable, an amount mismatch) still count against the online share; no AGOVA support contact to name in emails.
4. Before the first guest-facing email (booking confirmation): adopt React Email in `packages/notifications` as its own small slice. Move the existing plain-text emails onto one shared layout and keep a plain-text part for every email. Check the API bundle size and startup, since tsup bundles React into the API. Best after email sending moves to AGOVA's own domain.
5. Optional: upgrade local Node to 22.18 or newer to remove the version pins above.
6. Later, when needed: a week view for bookings, or a per-day summary call if a month passes 1,000 bookings; a profile page (reopen `/update-user` with it), CSP violation reporting before the pilot (ADR-0009), and handling account deletion for members (ADR-0012).
