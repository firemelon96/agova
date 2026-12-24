# ADR-0001: Modular monolith application architecture

- Status: Accepted
- Date: 2026-12-05
- Decision owner: Product owner

## Context

AGOVA is starting with a small team, AI-assisted development, a cost-conscious hosting budget, and an MVP that activates a single booking model for a Palawan pilot. We need an application architecture that keeps business rules in one authoritative place while allowing the web app, API, and background jobs to run and scale as separate processes. SAD v1.1 §7 and §22 propose a modular monolith.

## Decision drivers

- Small team and limited operational capacity (one VPS baseline is proposed, not confirmed).
- Booking allocation must be transactional against one PostgreSQL source of truth.
- Clear module boundaries to limit AI-generated architecture drift (SAD §20).
- Ability to scale web, API, and worker processes independently later (SAD §6).
- Fast iteration while product decisions (PD-001 to PD-011) are still open.

## Options considered

### Option A: Modular monolith in a pnpm + Turborepo monorepo

One codebase with deployable apps (`apps/web`, `apps/api`, later `apps/worker`, `apps/booking-widget`) and domain packages (`packages/booking`, `packages/availability`, `packages/payments`, …) sharing one PostgreSQL database.

Benefits: one transaction boundary for bookings; simple local setup and deployment; refactoring across modules is cheap; package boundaries make dependencies explicit.
Trade-offs: discipline is needed to stop modules from reaching into each other; all modules share one database and release cadence.

### Option B: Microservices

Separate services (booking, payments, notifications, identity), each with its own datastore, communicating over HTTP or a message bus.

Benefits: independent deployment and scaling per service; strong isolation.
Trade-offs: distributed transactions make no-overbooking much harder; much higher operational cost (service discovery, messaging, observability); premature for an unvalidated product.

### Option C: Single unstructured application

One Next.js app with API routes and business logic mixed into the UI layer.

Benefits: fastest initial start.
Trade-offs: business rules leak into UI; no authoritative API boundary for the widget; hard to add a worker or second client later; conflicts with CLAUDE.md principle 3.

## Decision

**Accepted (2026-12-05):** Option A, a modular monolith in a pnpm + Turborepo monorepo. Web, API, and worker run as separate processes built from the same repository. The Express API is the authoritative business-logic and data-access boundary. No microservices for the MVP.

## Consequences

### Positive

- Booking allocation, payment records, and tenant data stay within one PostgreSQL transaction boundary.
- One repository, toolchain, and CI pipeline.
- Domain packages can be extracted later if a measured need appears.

### Negative / trade-offs

- Module boundaries depend on discipline and review rather than on network isolation.
- All processes share one database, so a heavy workload can affect others until it is separated.

### Risks

- Boundary erosion (for example, apps importing each other's internals, or domain packages importing provider SDKs). Mitigation: dependency rules in CLAUDE.md and `.claude/rules/architecture.md`; consider adding lint-enforced import boundaries in Phase 1.

## Follow-up actions

- [x] Scaffold the monorepo in Phase 1 (repository foundation) once Phase 0 exit criteria are met or the owner approves starting Phase 1 earlier. Done (2026-12-05).
- [ ] Evaluate a lint rule or tool to enforce package import boundaries.
- [ ] Introduce `apps/worker` only when asynchronous jobs are needed (SAD §8.1).

## References

- SAD v1.1 §6, §7, §9, §20, §22 (`docs/architecture/SAD.md`)
- Related ADRs: ADR-0002, ADR-0003, ADR-0007
