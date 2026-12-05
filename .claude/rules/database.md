---
paths:
  - "packages/db/**"
  - "**/*.prisma"
  - "**/migrations/**"
---

# Database rules

- PostgreSQL is the source of truth for tenant data, booking records, payment records, and capacity.
- Every tenant-owned record must be organization-scoped directly or through a rigorously enforced parent relationship.
- Use foreign keys, unique constraints, indexes, and check constraints where appropriate.
- Use decimal/numeric-safe representations for money; never use floating point for monetary calculations.
- Persist timestamps as UTC instants and retain IANA timezone information for business-local schedules.
- Booking allocation must use transactions and database-safe concurrency controls. A read-then-write sequence without protection is not acceptable.
- Migrations are append-only after being applied to shared environments. Do not rewrite an applied migration.
- Never run destructive database commands against shared/staging/production environments without explicit approval and a verified backup/rollback plan.
- Test migrations and important constraints against PostgreSQL, not only mocked repositories.
