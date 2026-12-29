-- Accommodation (ADR-0022), part 1: the service kind, and nights beside hours and days. On their
-- own because PostgreSQL does not let a new enum value be used in the transaction that adds it,
-- and part 2 names them in its checks.

-- AlterEnum
ALTER TYPE "service_kind" ADD VALUE 'ACCOMMODATION';

-- AlterEnum
ALTER TYPE "rental_period_unit" ADD VALUE 'NIGHT';
