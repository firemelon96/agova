# ADR-0019: Platform operator access and the Kumpas dashboard

- Status: Accepted. Amended 2026-12-26: setup progress (decision 8, by the owner; its board waits for
  approval)
- Date: 2026-12-21
- Decision owner: Product owner (decisions of 2026-12-21)

## Context

The SAD (§4) lists a Kumpas operator who supports businesses and watches the platform, with
"separate platform-operator access; not a normal tenant role". Nothing in the app gives that
access today. The operator (the product owner) creates businesses and changes their plan and
service limit with commands on the server (`org:create`, `org:set-plan`,
`org:set-service-limit`, ADR-0012 and ADR-0017), and sees how the pilot is going only by asking
the businesses or querying the database.

The owner asked for a dashboard of every business. It is the first screen in Kumpas that reads
across organizations, so who may open it, and what it may show, are decided here before it is
built. The proposal is the "Kumpas dashboard (proposal)" page on the wireframes canvas
(2026-12-21).

## Decision drivers

- Tenant isolation (ADR-0002) stays the rule everywhere else: a bug here would show every
  business's figures, so access must be narrow, simple to check and impossible to grant from the
  app.
- Businesses control their guests' details; Kumpas only processes them (privacy policy, D6).
  The operator needs to see how businesses are doing, not who their guests are.
- The pilot has one operator and a handful of businesses: the smallest thing that works.
- Changes to businesses already have server commands; a second way to make them needs its own
  checks and audit trail.

## Options considered

### Who is an operator

**A. A list of emails in the API's settings (`OPERATOR_EMAILS`).**
Benefits: nothing in the database, so no bug, migration or business admin can grant it; empty
means nobody, which also keeps the dashboard off where it isn't set. Trade-offs: adding or
removing an operator needs the server and a restart.

**B. A flag on the user, set by a server command.**
Benefits: easier to add a second operator later. Trade-offs: a new column every check must
respect, and a database write (or bug) can grant it.

### What it does

**A. Read only.** **B. Read, plus actions that replace the server commands.** B is more useful,
but each action needs its own permission checks, audit trail and tests.

### What it shows of guests

**A. Counts and totals only.** **B. Guest details too, for support**, which needs the privacy
review (D6) and an access log.

## Decision

Option A on all three (owner, 2026-12-21):

1. **Who.** A signed-in user is an operator when their account's email is in `OPERATOR_EMAILS`
   (comma-separated, compared without case, each a valid email, checked at start-up) **and** the
   email is verified. Empty or unset: nobody. Operator access is not an organization role and
   gives no access to any business's own pages or API.
2. **Recent sign-in.** The dashboard and its API need a sign-in within the last 15 minutes
   (`RECENT_SIGN_IN_SECONDS`, as for ownership transfer and PayMongo changes); otherwise the
   person is asked to sign in again and comes back to it.
3. **Hidden from others.** For anyone who is not an operator, the page and its API answer
   "not found" (404), as organizations do for non-members, so their existence isn't revealed.
   Signed out: 401, as everywhere.
4. **Read only.** `GET /api/v1/platform/overview?period=7d|30d|90d` (default 30d) and the
   `/platform` page. Creating businesses and changing plans and service limits stay server
   commands.
5. **Counts and totals only.** Platform totals (businesses by plan, active members, bookings
   made online and by staff, guests booked, deposits received less refunds) and one row per
   business (name and address, plan, owner's email, members, services against the limit,
   bookings in the period, last booking, PayMongo none / test / live, website published,
   created). Never a guest's name, email, phone or notes. The owner's email is shown: it is a
   Kumpas account the operator set up, and the operator needs it for support.
6. **Computed on request** from existing tables; no new tables or columns.
7. **Separate from the business app.** Its own page with a top bar and no business sidebar;
   operators see a "Kumpas dashboard" item in their account menu (`/api/v1/me` says whether the
   person is an operator). Nobody else sees a link to it.

Owner decision, 2026-12-26:

8. **Setup progress.** Each business shows how far it has got, in three steps, and the next one to
   help it with:
   - **Owner joined:** the owner's account email is verified (invitation accepted, or Google).
   - **Tour published:** at least one service is published now.
   - **First online booking:** a booking made online that is confirmed, completed or a no-show.
     Pending, expired and cancelled ones don't count, so test bookings drop out once cancelled.

   The dashboard counts the businesses at each step, and "Worth a look" has one "Setup" entry per
   stuck business, for the first that applies: the owner has not joined 3 days after the business
   was created (when the invitation link expires); no published tour after 7 days; no booking of
   any kind after 14 days, which replaces the "No booking yet" entry. A business taking only staff
   bookings is not listed as stuck. The steps are worked out on request from existing tables, as
   they stand now, so one can go back to not done (its only published tour archived, for example).
   When a tour was first published is not recorded; the operator notes it if needed.

## Consequences

### Positive

- The operator sees the pilot at a glance without touching the database.
- Access can't be granted from inside the app, and is off wherever `OPERATOR_EMAILS` is unset,
  so the branch can be merged and deployed before the operator turns it on.
- No guest details leave the businesses' own pages.

### Negative / trade-offs

- Adding an operator means editing `.env.production` and redeploying.
- Signing in again every 15 minutes on a read-only page.
- Changes still need the server.

### Risks

- A mistake in the operator check exposes every business's figures. The check runs before any
  query, in one place, with its own tests (not signed in, non-operator owner, unverified email,
  empty setting, stale sign-in), and the change gets a security review.
- An operator's account taken over shows the same figures; two-factor sign-in for operators is a
  follow-up.
- The queries read every business; fine at pilot scale, grouped queries if it grows.

## Follow-up actions

- [x] Contract, `OPERATOR_EMAILS` and the operator check, with tests
- [x] Overview queries and `GET /api/v1/platform/overview`, with integration tests
- [x] `isOperator` on `/api/v1/me`
- [x] The `/platform` page and the account menu item, toward the canvas board
- [x] Settings in `.env.example`, `deploy/.env.production.example` and `deploy/compose.yml`;
      security review
- [ ] Setup progress (decision 8): the owner approves the board; then the contract and query, the
      page, tests for each rule, and a security review
- [ ] Later, if needed: actions that replace the server commands (a new decision), two-factor
      sign-in for operators

## References

- SAD §4 (actors), §14 (API routes)
- ADR-0002 (shared-schema tenancy), ADR-0009 (session boundary), ADR-0012 (roles; recent sign-in),
  ADR-0016 (business Overview; periods), ADR-0017 (plans)
- Wireframes canvas, page "Kumpas dashboard (proposal)", board `PlatformOverview`
