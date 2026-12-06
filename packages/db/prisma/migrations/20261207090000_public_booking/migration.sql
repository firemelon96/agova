-- Booking slice 2 (ADR-0004): the public booking page's address and online bookings.

-- AlterEnum
ALTER TYPE "booking_source" ADD VALUE 'ONLINE';

-- AlterTable
ALTER TABLE "organization" ADD COLUMN "slug" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "organization_slug_key" ON "organization"("slug");

-- Lowercase letters and digits in groups joined by single hyphens, 3-40 characters.
ALTER TABLE "organization" ADD CONSTRAINT "organization_slug_check"
  CHECK ("slug" IS NULL OR ("slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length("slug") BETWEEN 3 AND 40));
