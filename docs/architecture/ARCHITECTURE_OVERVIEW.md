# Kumpas Architecture Overview

Status: Baseline summary of the approved SAD v1.1 (`docs/architecture/SAD.md`). The SAD wins where the two differ. Open decisions are listed in `OPEN_DECISIONS.md`.

## Architecture style

Modular monolith in a pnpm/Turborepo monorepo. Separate web, API, and (when needed) worker processes. No microservices for the initial release.

## Proposed stack

- Next.js App Router: dashboard and hosted public booking pages.
- Express + TypeScript: REST API and authoritative business logic.
- Shared Zod schemas (`packages/validation`): API contract for the API and its clients. OpenAPI/Orval deferred.
- React + Vite: embeddable booking widget when needed.
- PostgreSQL + Prisma: source of truth and data access.
- Better Auth: candidate authentication framework; API session verification must be explicitly designed.
- Zod: boundary validation.
- Tailwind CSS + shadcn/ui: UI.
- Vitest, Supertest, Playwright: test strategy.
- Docker / Compose / Nginx: proposed deployment baseline.
- Redis + BullMQ: add when asynchronous jobs are needed.
- One payment provider first, behind an adapter.

## Core boundaries

- Web/widget: presentation and user interaction.
- API: authentication boundary, authorization, orchestration, business rules, persistence.
- Domain modules: booking, availability, payments, notifications.
- Database: authoritative tenant and booking state.
- Worker: asynchronous delivery and scheduled tasks.

## Critical invariants

1. Organization membership is checked server-side.
2. Every tenant-owned record is organization-scoped.
3. Booking allocation is transactional and concurrency-safe.
4. Booking and payment states are separate.
5. Provider webhooks are signature-verified and idempotent.
6. Persisted instants use UTC; business schedules retain IANA timezone context.
7. Guest booking access is non-guessable and limited.

## Proposed repository layout

```text
apps/
  web/
  api/
  worker/
  booking-widget/
packages/
  db/
  auth/
  booking/
  availability/
  payments/
  notifications/
  validation/
  api-client/
  ui/
  config/
docs/
```

Inspect actual repository structure before assuming these folders exist. Widget, worker, and optional packages can be introduced only when justified.
