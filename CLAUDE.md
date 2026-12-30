# Kumpas (codename AGOVA) — Claude Code Project Instructions

## Project identity

Kumpas is a multi-tenant booking and scheduling SaaS for service businesses. Its product name was AGOVA until 2026-12-09 (ADR-0013); AGOVA remains the internal codename in packages (`@agova/...`), the repository, the database and other identifiers users never see. Initial commercial validation is planned in Palawan, Philippines, with potential expansion across the Philippines and internationally.

Kumpas is a business booking-management platform, not a consumer travel marketplace, tour operator, or booking aggregator.

## Product intent

Businesses use Kumpas to publish bookable services, manage availability and reservations, handle customers, and optionally collect payments through their own payment provider account.

The product may eventually support:
- Capacity-based bookings (tours, classes, group activities).
- Inventory/date-range bookings (rentals, units, equipment).
- Appointment/time-slot bookings (services and consultations).

Do not assume all three models are in the MVP. The first booking model and initial pilot segment remain product decisions.

## Architecture baseline

The approved direction is a modular monolith in a pnpm + Turborepo monorepo.

Stack:
- TypeScript, strict mode.
- Next.js App Router for dashboard and hosted public booking pages.
- Express REST API as the authoritative business-logic and data-access boundary.
- Shared Zod schemas in `packages/validation` as the API contract; OpenAPI and Orval are deferred (SAD v1.1).
- The embeddable widget is an iframe of the web app's `/embed/*` pages, opened by a plain-JS loader (`apps/web/public/embed.js`), on the same public booking API (ADR-0006). There is no separate widget app.
- PostgreSQL as the source of truth; Prisma for ORM and migrations.
- Better Auth, with an explicit API session-verification boundary (ADR-0007, ADR-0009).
- Zod for input validation.
- Tailwind CSS + shadcn/ui.
- Vitest, Supertest, and Playwright.
- Docker-based deployment on one VPS behind the server's nginx, at getkumpas.com (ADR-0008).

Optional/later:
- Redis + BullMQ when asynchronous jobs are needed.
- Resend for email (in use). Images are on Cloudflare R2, uploaded through the API (ADR-0018, replacing the earlier Cloudinary proposal).
- One payment provider first: PayMongo, through each business's own account (ADR-0005). No live keys until PayMongo confirms platform use.
- Sentry for server-side errors (in use since 2026-12-19).
- Socket.IO, AI services, Kubernetes, Kafka, and complex observability are not MVP requirements.

## Non-negotiable engineering principles

1. Read the relevant product and architecture docs before changing architecture or domain behavior.
2. Do not invent requirements. Identify assumptions and ask for a decision when the missing information changes behavior.
3. Keep business rules in API/domain/application modules, not in UI components or the booking widget.
4. Enforce organization membership and tenant scoping on the server for every protected tenant operation.
5. Treat PostgreSQL as the source of truth for bookings and capacity. Use transactions and database constraints/locking for allocation; Redis locks alone are insufficient.
6. Keep booking state and payment state separate.
7. A browser redirect is not proof of payment. Verify provider webhooks and make processing idempotent.
8. Do not store raw card data.
9. Use UTC for persisted instants and retain the organization's IANA timezone for local scheduling.
10. Validate untrusted inputs at boundaries with Zod or the project's established validation layer.
11. Prefer the smallest change that satisfies the approved acceptance criteria.
12. Add or update tests with behavior changes. Never claim tests passed unless they were actually run.
13. Do not add dependencies, services, abstractions, or microservices without explaining the need.
14. Do not perform destructive Git, database, or infrastructure actions without explicit approval.
15. Never expose secrets in source, logs, examples, screenshots, or commits.

## Token-efficient operating rules

- Start by reading this file, then inspect only the relevant docs and source files.
- Use `/project-audit` for initial discovery; do not repeatedly scan the entire repository.
- Before implementation, produce a short plan with impacted files, assumptions, risks, and tests.
- Implement one bounded task or vertical slice at a time.
- Do not reread large documents if a relevant section or summary is sufficient.
- Do not spawn subagents for trivial changes. Delegate only independent work that benefits from a separate context.
- Ask subagents for concise findings with file paths, not long narrative reports.
- Avoid repeatedly printing full files or huge command output. Use targeted searches and diffs.
- Do not regenerate documentation that has not changed.
- At the end of a session, use `/session-close` and update only the relevant project notes.

## Required workflow for feature work

1. Understand the request and identify the relevant product requirement.
2. Read the relevant architecture/domain docs and inspect the existing implementation.
3. Clarify unresolved behavior before coding.
4. Write acceptance criteria and a small implementation plan.
5. Implement the smallest complete vertical slice.
6. Run focused tests, typecheck, lint, and relevant integration/E2E tests.
7. Review the diff for security, tenant boundaries, migrations, and unintended scope.
8. Update docs/ADR only when a decision or contract changed.
9. Summarize files changed, commands run, results, known gaps, and next step.

## Monorepo conventions

The layout (2026-12-30):

```text
apps/
  web/                 # Next.js dashboard, hosted public pages, /embed pages and embed.js (the widget, ADR-0006)
  api/                 # Express REST API; also expires unpaid holds (ADR-0005, no worker)
  e2e/                 # Browser tests (Playwright), run on a development machine only
packages/
  db/                  # Prisma schema, migrations, database client
  auth/                # Auth configuration and shared helpers
  booking/             # Booking rules shared by the API and web: price, seats, deposits
  payments/            # Provider-neutral payment contracts, the PayMongo adapter
  notifications/       # Email templates and dispatch (Resend, outbox, memory)
  validation/          # Shared Zod schemas: the API contract
  error-reporting/     # Server-side errors to Sentry, personal data scrubbed (PILOT_READINESS D3)
  config/              # Shared tooling configuration
deploy/                # Production: Compose, nginx, backups, deploy script and server guides (ADR-0008)
staging/               # A branch's production images on the owner's Mac (`pnpm staging:up <branch>`)
docs/
```

Not created, and added only when a need is approved: `apps/worker` (background jobs, with Redis + BullMQ), `packages/availability` (availability rules live in the API and `packages/booking` for now), `packages/api-client` (OpenAPI and Orval are deferred) and `packages/ui` (shared UI stays in `apps/web/src/components`). Inspect the repository before assuming a directory exists.

## Dependency boundaries

- Apps may depend on packages; domain packages must not import from apps.
- Booking and availability must not depend on a specific payment gateway.
- Payment adapters translate provider-specific details into internal contracts.
- Do not create circular dependencies.
- Keep shared UI presentational; business workflows belong in domain/application layers.
- Centralize Prisma schema and migrations in `packages/db` if that package exists.

## Definition of done

A task is not done merely because code was written. It is done when:
- Acceptance criteria are met.
- Relevant tests are added/updated and pass.
- Typecheck and lint pass for affected workspaces, where configured.
- Tenant authorization and data integrity are considered.
- No unrelated changes or secrets are included.
- Documentation is updated if behavior, setup, or architecture changed.
- The final response reports actual verification and remaining risks.

## Source of truth and conflict handling

Priority:
1. Explicit product-owner decisions recorded in approved docs/ADRs.
2. Current approved requirements and SAD (`docs/architecture/SAD.md`, approved baseline; its open decisions stay open).
3. Existing implementation and tests, when consistent with approved docs.
4. This instruction file.
5. Claude's assumptions.

If sources conflict, stop and report the conflict. Do not silently choose.
