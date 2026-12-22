-- Rentals (ADR-0021), part 1: the service kind. On its own because PostgreSQL does not let a new
-- enum value be used in the transaction that adds it, and part 2 names it in its checks.

-- AlterEnum
ALTER TYPE "service_kind" ADD VALUE 'RENTAL';
