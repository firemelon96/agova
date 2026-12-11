-- Tour services (ADR-0014): day and package tours, joiner and private booking, departure periods,
-- and a package's itinerary and inclusions. Existing services become day tours with joiners on.

-- CreateEnum
CREATE TYPE "service_kind" AS ENUM ('TOUR');
CREATE TYPE "tour_type" AS ENUM ('DAY', 'PACKAGE');

-- AlterTable
ALTER TABLE "service" ADD COLUMN "kind" "service_kind" NOT NULL DEFAULT 'TOUR',
ADD COLUMN "tourType" "tour_type" NOT NULL DEFAULT 'DAY',
ADD COLUMN "durationDays" INTEGER,
ADD COLUMN "durationNights" INTEGER,
ADD COLUMN "joinerEnabled" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN "departurePeriods" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN "itinerary" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN "inclusions" JSONB NOT NULL DEFAULT '[]',
ALTER COLUMN "adultPrice" DROP NOT NULL;

ALTER TABLE "departure" ADD COLUMN "periodName" TEXT,
ADD COLUMN "blockedById" UUID;

-- CreateIndex
CREATE INDEX "departure_blockedById_idx" ON "departure"("blockedById");

-- AddForeignKey
ALTER TABLE "departure" ADD CONSTRAINT "departure_blockedById_fkey" FOREIGN KEY ("blockedById") REFERENCES "departure"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Prisma does not model CHECK constraints; added by hand. The API checks the same rules first.

-- A day tour has minutes and no days; a package has 2-30 days, as many nights or one fewer, and
-- minutes derived from its days.
ALTER TABLE "service" DROP CONSTRAINT "service_duration_check";
ALTER TABLE "service" ADD CONSTRAINT "service_duration_check" CHECK (
    ("tourType" = 'DAY' AND "durationMinutes" BETWEEN 1 AND 10080
        AND "durationDays" IS NULL AND "durationNights" IS NULL)
    OR ("tourType" = 'PACKAGE' AND "durationDays" BETWEEN 2 AND 30
        AND "durationNights" IN ("durationDays" - 1, "durationDays")
        AND "durationMinutes" = "durationDays" * 1440)
);

-- The adult price may now be null (private-only tours).
ALTER TABLE "service" DROP CONSTRAINT "service_prices_check";
ALTER TABLE "service" ADD CONSTRAINT "service_prices_check" CHECK (
    ("adultPrice" IS NULL OR "adultPrice" BETWEEN 0 AND 100000000)
    AND ("childPrice" IS NULL OR "childPrice" BETWEEN 0 AND 100000000)
    AND ("infantPrice" IS NULL OR "infantPrice" BETWEEN 0 AND 100000000)
    AND ("privatePrice" IS NULL OR "privatePrice" BETWEEN 0 AND 100000000)
);

-- A tour with joiners has an adult price. A private-only tour has a private price and no
-- per-person prices: it takes every age (owner decision, 2026-12-11).
ALTER TABLE "service" ADD CONSTRAINT "service_modes_check" CHECK (
    ("joinerEnabled" AND "adultPrice" IS NOT NULL)
    OR (NOT "joinerEnabled" AND "privatePrice" IS NOT NULL
        AND "adultPrice" IS NULL AND "childPrice" IS NULL AND "infantPrice" IS NULL)
);

ALTER TABLE "service" ADD CONSTRAINT "service_details_check" CHECK (
    jsonb_typeof("departurePeriods") = 'array'
    AND jsonb_typeof("itinerary") = 'array'
    AND jsonb_typeof("inclusions") = 'array'
);

ALTER TABLE "departure" ADD CONSTRAINT "departure_period_name_check" CHECK (
    "periodName" IS NULL OR char_length("periodName") BETWEEN 1 AND 40
);

-- A closed departure is empty, is not itself private, and is closed by another departure.
ALTER TABLE "departure" ADD CONSTRAINT "departure_block_check" CHECK (
    "blockedById" IS NULL OR ("blockedById" <> "id" AND "seatsTaken" = 0 AND NOT "isPrivate")
);
