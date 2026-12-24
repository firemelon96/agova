# ADR-0002: Multi-tenancy with a shared PostgreSQL schema and organization-scoped records

- Status: Accepted
- Date: 2026-12-05
- Decision owner: Product owner

## Context

AGOVA serves many businesses (organizations) from one platform. Each organization's services, availability, bookings, customers, and payments must be isolated from every other organization. We need a tenancy model that is economical for early SMB SaaS and still enforces isolation reliably. SAD v1.1 §10.2, §13.1, and §22 propose shared-database, shared-schema tenancy.

## Decision drivers

- Tenant data leakage is a severe privacy and security risk (SAD §20).
- Low operational cost and simple migrations for a small team.
- Booking and capacity integrity depend on PostgreSQL transactions and constraints.
- Expected early scale: tens to low hundreds of small organizations, not large enterprises with dedicated-infrastructure needs.

## Options considered

### Option A: Shared database, shared schema, `organizationId` on tenant-owned records

Benefits: one schema and one migration path; cheap to run; cross-tenant platform operations (support, reporting) are straightforward.
Trade-offs: isolation depends on correct application-level scoping in every query; a missing filter can leak data.

### Option B: Shared database, schema per tenant

Benefits: stronger logical separation; per-tenant backup is easier.
Trade-offs: migrations must run per schema; awkward with Prisma; more operational overhead as tenants grow.

### Option C: Database per tenant

Benefits: strongest isolation; per-tenant scaling and residency.
Trade-offs: highest cost and operational burden; impractical at early SMB scale.

## Decision

**Accepted (2026-12-05):** Option A. All tenants share one PostgreSQL database and schema. The rules:

- Every tenant-owned record has an `organizationId`, directly or through a strictly enforced parent relationship.
- The API derives organization access from the authenticated user's membership and never trusts a client-supplied `organizationId` alone.
- Tenant-scoped uniqueness uses compound unique constraints and indexes that include `organizationId`.
- Public booking endpoints expose only published data and explicitly permitted actions.
- PostgreSQL row-level security may be added later as defense in depth. It does not replace application authorization or tests.

## Consequences

### Positive

- Simple, cheap operations with one migration path.
- Booking transactions and constraints work across one schema.

### Negative / trade-offs

- Tenant isolation relies on consistent application-level enforcement.
- Per-tenant export, deletion, or restore needs deliberate tooling.

### Risks

- A missed `organizationId` filter leaks data. Mitigation: centralized tenant-scoped data-access helpers, negative cross-tenant tests for every protected operation (roadmap Phase 2 exit criterion), and review by the `database-reviewer` and `security-reviewer` agents.
- Noisy-neighbour load from one large tenant. Mitigation: monitor; revisit if measured.

## Follow-up actions

- [x] Design centralized tenant-scoping helpers in the API/data-access layer (Phase 2). Done: `apps/api/src/organizations/membership.ts`.
- [ ] Add cross-tenant denial tests as a standard for every protected route.
- [ ] Define data retention, deletion, and export policies before production onboarding (SAD §10.3).
- [x] Decide organization roles (PD-010) before the membership schema is finalized. Decided 2026-12-06 (ADR-0012).

## References

- SAD v1.1 §10.2, §10.3, §13.1, §20, §22 (`docs/architecture/SAD.md`)
- Related ADRs: ADR-0001, ADR-0007
