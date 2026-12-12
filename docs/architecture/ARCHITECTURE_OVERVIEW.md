# Kumpas Architecture Overview

Status: Baseline summary of the approved SAD v1.1 (`docs/architecture/SAD.md`). The SAD wins where the two differ. Open decisions are listed in `OPEN_DECISIONS.md`.

## Architecture style

Modular monolith in a pnpm/Turborepo monorepo. Separate web, API, and (when needed) worker processes. No microservices for the initial release.

## Proposed stack

- Next.js App Router: dashboard and hosted public booking pages.
- Express + TypeScript: REST API and authoritative business logic.
- Shared Zod schemas (`packages/validation`): API contract for the API and its clients. OpenAPI/Orval deferred.
- Embeddable widget: an iframe of the web app's `/embed` pages opened by `embed.js`, on the same public API (ADR-0006).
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
- Worker: asynchronous delivery and scheduled tasks, when needed. For now the API expires unpaid holds itself (ADR-0005).

## Critical invariants

1. Organization membership is checked server-side.
2. Every tenant-owned record is organization-scoped.
3. Booking allocation is transactional and concurrency-safe.
4. Booking and payment states are separate.
5. Provider webhooks are signature-verified and idempotent.
6. Persisted instants use UTC; business schedules retain IANA timezone context.
7. Guest booking access is non-guessable and limited.

## Repository layout (2026-12-12)

```text
apps/
  web/            # dashboard, hosted public pages, /embed pages and embed.js
  api/
packages/
  db/
  auth/
  booking/
  payments/
  notifications/
  validation/
  config/
docs/
```

Not created, and added only when justified: `apps/worker`, `packages/availability`, `packages/api-client` and `packages/ui`. There is no separate widget app (ADR-0006). Inspect the repository before assuming a folder exists.
