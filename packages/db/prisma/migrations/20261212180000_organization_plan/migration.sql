-- Plans (ADR-0017): "Booking page and widget" or "Website", set by the Kumpas team. Every
-- organization starts on the booking page plan, as today.

-- CreateEnum
CREATE TYPE "organization_plan" AS ENUM ('BOOKING_PAGE', 'WEBSITE');

-- AlterTable
ALTER TABLE "organization" ADD COLUMN "plan" "organization_plan" NOT NULL DEFAULT 'BOOKING_PAGE';
