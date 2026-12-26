# Feature plan: browser tests with Playwright

Status: Approved by the owner on 2026-12-24, for development machines only. The CI job (task 6) is
left out until the owner asks for it. Tasks 1 to 5 are done (2026-12-24).

**On `main` (2026-12-26, owner approval):** the tests were built on `feat/rentals` and copied to
`main` for the tours pilot, without what `main` doesn't have. Flows 5 and 6 and the rental half of
flow 8 stay on that branch; flows 9 and 10 use a tour here instead of a transfer and a rental. The
setup is the same on both. When `feat/rentals` is merged, take its version of the test files.

## Outcome

The paths a pilot business and its guests depend on are checked in a real browser before each
release, on a phone and a desktop size. Today unit and database tests cover the rules, and
screens are checked by hand.

## Requirement references

- SAD §17 (testing: "Business onboarding, service publish, customer booking, payment outcome,
  cancellation") and "Critical E2E booking paths pass in staging".
- ADR-0009 follow-up: sign-in, account and sign-out.
- PILOT_READINESS exit item: the main booking paths pass before each release. Staging is on hold,
  so these tests run against a throwaway local copy; they don't replace staging.

## Scope

In scope: Google Chrome at desktop and phone size, the flows below, and a stand-in for PayMongo.

Out of scope: the real PayMongo page (it stays a manual check, [paymongo.md](../paymongo.md)),
Google sign-in, sending real email, screenshot comparison, load tests, tests against production.
Safari's engine (WebKit) can follow once the first flows are stable: the widget runs in an
iframe, where Safari is the strictest.

## New dependency

`@playwright/test` (Apache-2.0; 1.66.1 is the latest on 2026-12-24), pinned, as a development
dependency of a new workspace `apps/e2e`. Why: Vitest and Supertest cannot click through a page,
and the SAD already names Playwright. It is separate from `apps/web` because it starts both apps,
and so it stays out of the Docker images. The tests use the installed Google Chrome: Playwright's
own Chromium no longer supports macOS 13, which the owner's Mac runs.

## How it runs

- **Own database:** `agova_e2e`, in its own PostgreSQL container with made-up credentials
  (`apps/e2e/compose.yaml`, port 5440), kept in memory and started empty for each run. Its address is
  fixed in the test code, so the tests can't reach the development data.
- **Own ports:** web on 3200, API on 4200, the PayMongo stand-in on 4300, so `pnpm dev` can stay on.
- **Own settings:** the tests start the built apps with settings written in the test code
  (made-up secrets) and never load the root `.env`. The package's `start` script loads that file,
  so the tests run `dist/server.js` directly, and `SKIP_ROOT_ENV` stops the web app's config from
  reading it. (Prisma's config does read it for the migrations, but the tests' database address wins.)
- **Not production mode for the API:** it refuses `PAYMONGO_API_URL`, the outbox email transport
  and test keys when `NODE_ENV=production`. The web app runs its production build.
- **Email:** `EMAIL_TRANSPORT=outbox`; tests read invitation and reset links from the folder.
- **PayMongo stand-in:** a small server that answers the calls the adapter makes and sends a signed
  webhook. The app sends guests only to https pages, so the page with Pay and Cancel has a made-up
  https address that the tests answer inside the browser. The API's own signature check stays in use.
- **Test data:** each test makes its own business with the operator's command, and its services in
  the pages or through the API, with dates counted from today, so tests share nothing and don't
  depend on order.
- **Rate limits stay on.** Each test sends its own `X-Forwarded-For` address, as the database
  tests do. Tests about something else sign in through the API, without the form.

## Flows

| # | Flow | Sizes |
|---|---|---|
| 1 | Sign in, wrong password, account page, sign out; a signed-out visitor is sent to sign in | Desktop |
| 2 | Invitation: open the emailed link, set a password, see the business | Desktop |
| 3 | Owner creates and publishes a tour; it appears on the booking page | Desktop |
| 4 | Guest books a tour without a deposit; sees the booking; staff see it and cancel it | Both |
| 5 | Guest books a transfer with a pick-up place, and as the whole vehicle | Both |
| 6 | Guest books a rental for a period; a period with nothing free is refused | Both |
| 7 | Deposit: pay at the stand-in, booking confirmed by the webhook; cancel instead, not confirmed | Both |
| 8 | Staff add a tour and a rental booking | Desktop |
| 9 | Widget: a page on another address opens the iframe and a guest books in it | Both |
| 10 | Tenant isolation: a member of business A opens business B's addresses and sees nothing of it | Desktop |
| 11 | Marketing home page: name field, plan buttons, videos on Play, links, search details, no scripts | Both |
| 12 | Request access: the form is emailed; missing answers; a failed send and a second try | Both |

## Acceptance criteria

- [ ] Given a clean checkout with PostgreSQL running, when `pnpm test:e2e` runs, then all flows
      pass without a `.env` and without
      changing the development database.
- [x] Given a guest who returns from the payment page before the webhook arrives, then the page
      doesn't say the deposit is paid; it does once the webhook is processed.
- [x] Given a test that fails, then its trace and screenshot are kept in `apps/e2e/test-results`
      and hold only made-up data.
- [x] Given ten runs in a row, then none fails by chance. No test waits for a fixed time.
- [x] No page logs an error in the browser console during a flow.

## Impact

- New: `apps/e2e` (settings, setup, stand-in, tests), a `test:e2e` script at the root, ignore rules
  for results.
- Changed: `apps/web/next.config.ts` (`SKIP_ROOT_ENV`), `CLAUDE.md` (layout), README (how to run),
  ADR-0009 (its item ticked).
- App code: only accessible names where a control has none. No schema, migration or API change.
- Tests find controls by role and label, as a screen reader does, so they also catch missing labels.

## CI (left out for now)

If the owner asks for it: a separate `e2e` job: PostgreSQL, install, Chromium (cached), build, run; actions pinned by SHA.
The Docker images job waits for it, so a failing booking path publishes no image. Its running time
is unknown until task 2 measures it, and GitHub minutes ran out this month, so:

- **Recommended:** run on pushes to `main` and on demand, not on every pull request. Problems then
  show after a merge but before an image exists to deploy.
- Alternative: run on every pull request too. Problems show earlier, for more minutes.

## Tasks, each reviewed on its own

1. Done (2026-12-24): `apps/e2e` with its own database, starting both apps, and flow 1 (5 tests; ten
   runs in a row passed; about 1.5 minutes with the build).
2. Done (2026-12-24): flows 2, 3 and 4, the guest's flow on both sizes (10 tests in all; ten runs in a
   row passed, 100 of 100).
3. Done (2026-12-24): flows 5 and 6 on both sizes and flow 8 (11 more tests, 26 in all; 130 of
   130 over ten runs).
4. Done (2026-12-24): the PayMongo stand-in and flow 7 on both sizes, and connecting PayMongo on the
   Payments page (50 of 50 over ten runs).
5. Done (2026-12-24): flow 9 on both sizes and flow 10 (5 more tests, 32 in all). The widget's phone
   size uses normal screen density, because desktop Chrome imitating a phone lays out a frame from
   another site too small.
6. Left out: the CI job. The release checklist has `pnpm test:e2e` (2026-12-24).
7. Done (2026-12-25, owner request): the marketing home page and the request form, on both sizes
   (`marketing-home.spec.ts`, `marketing-request-access.spec.ts`; 60 tests in all, of which 2 are for
   the other size and skipped). The request's email is read from the outbox. Not covered: the page
   when `CONTACT_EMAIL` is unset, and the limits on how many requests can be sent.

If time is short, tasks 1, 2 and 4 give the most: they cover sign-in, a booking and a payment.

## Risks

- **The stand-in can differ from PayMongo.** It proves our side only, and accepts a return address
  that is not https, which PayMongo refuses; a real test payment stays on
  the release checklist when payment code changes.
- **Tests that fail by chance** get ignored. Limits: own data per test, no fixed waits, and
  no retries.
- **Dates:** near midnight in the business's timezone "today" changes; tests book two or more days
  ahead.
- **Branch order:** built on `feat/rentals`, because flows 5 and 6 need transfers and rentals; the
  copy on `main` leaves those out.

## Decisions

1. The plan and the new dependency: approved (owner, 2026-12-24).
2. Where it runs: development machines only (owner, 2026-12-24).
