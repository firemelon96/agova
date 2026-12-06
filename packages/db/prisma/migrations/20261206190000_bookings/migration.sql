
-- CreateEnum
CREATE TYPE "booking_status" AS ENUM ('PENDING', 'CONFIRMED', 'CANCELLED', 'COMPLETED', 'NO_SHOW', 'EXPIRED');

-- CreateEnum
CREATE TYPE "booking_source" AS ENUM ('WALK_IN', 'MESSENGER', 'PHONE', 'HOTEL', 'AGENT', 'OTHER');

-- CreateTable
CREATE TABLE "booking" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "departureId" UUID NOT NULL,
    "idempotencyKey" UUID NOT NULL,
    "reference" TEXT NOT NULL,
    "status" "booking_status" NOT NULL,
    "holdExpiresAt" TIMESTAMPTZ(3),
    "adults" INTEGER NOT NULL,
    "children" INTEGER NOT NULL DEFAULT 0,
    "infants" INTEGER NOT NULL DEFAULT 0,
    "isPrivate" BOOLEAN NOT NULL DEFAULT false,
    "seatsHeld" INTEGER NOT NULL,
    "source" "booking_source" NOT NULL,
    "sourceNote" TEXT NOT NULL DEFAULT '',
    "guestName" TEXT NOT NULL,
    "guestPhone" TEXT NOT NULL,
    "guestEmail" TEXT,
    "notes" TEXT NOT NULL DEFAULT '',
    "currency" TEXT NOT NULL,
    "priceLines" JSONB NOT NULL,
    "serviceName" TEXT NOT NULL,
    "listPriceAmount" INTEGER NOT NULL,
    "priceAmount" INTEGER NOT NULL,
    "includedFeesAmount" INTEGER NOT NULL,
    "payOnDayAmount" INTEGER NOT NULL,
    "totalAmount" INTEGER NOT NULL,
    "overrideReason" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "booking_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "booking_status_change" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "bookingId" UUID NOT NULL,
    "fromStatus" "booking_status",
    "toStatus" "booking_status" NOT NULL,
    "reason" TEXT,
    "changedById" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "booking_status_change_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "booking_departureId_organizationId_idx" ON "booking"("departureId", "organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "booking_reference_key" ON "booking"("reference");

-- CreateIndex
CREATE UNIQUE INDEX "booking_organizationId_idempotencyKey_key" ON "booking"("organizationId", "idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "booking_id_organizationId_key" ON "booking"("id", "organizationId");

-- CreateIndex
CREATE INDEX "booking_status_change_bookingId_organizationId_idx" ON "booking_status_change"("bookingId", "organizationId");

-- AddForeignKey
ALTER TABLE "booking" ADD CONSTRAINT "booking_departureId_organizationId_fkey" FOREIGN KEY ("departureId", "organizationId") REFERENCES "departure"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking" ADD CONSTRAINT "booking_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_status_change" ADD CONSTRAINT "booking_status_change_bookingId_organizationId_fkey" FOREIGN KEY ("bookingId", "organizationId") REFERENCES "booking"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_status_change" ADD CONSTRAINT "booking_status_change_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Prisma does not model CHECK constraints; added by hand. The API validates the same limits.
ALTER TABLE "booking" ADD CONSTRAINT "booking_reference_check"
    CHECK ("reference" ~ '^[2-9A-HJ-NP-Z]{8}$');
ALTER TABLE "booking" ADD CONSTRAINT "booking_party_check"
    CHECK ("adults" BETWEEN 1 AND 500 AND "children" BETWEEN 0 AND 500 AND "infants" BETWEEN 0 AND 500);
-- Everyone aboard takes a seat (ADR-0004 rule 2); a private booking holds every seat, at least
-- as many as its people.
ALTER TABLE "booking" ADD CONSTRAINT "booking_seats_check"
    CHECK ("seatsHeld" BETWEEN 1 AND 500
       AND "seatsHeld" >= "adults" + "children" + "infants"
       AND ("isPrivate" OR "seatsHeld" = "adults" + "children" + "infants"));
-- A pending booking holds its seats only until its hold ends.
ALTER TABLE "booking" ADD CONSTRAINT "booking_hold_check"
    CHECK ("status" <> 'PENDING' OR "holdExpiresAt" IS NOT NULL);
ALTER TABLE "booking" ADD CONSTRAINT "booking_amounts_check"
    CHECK ("listPriceAmount" BETWEEN 0 AND 1000000000
       AND "priceAmount" BETWEEN 0 AND 1000000000
       AND "includedFeesAmount" BETWEEN 0 AND 1000000000
       AND "payOnDayAmount" BETWEEN 0 AND 1000000000
       AND "totalAmount" BETWEEN 0 AND 1000000000
       AND "totalAmount" = "priceAmount" + "payOnDayAmount");
-- A changed price always has a reason (ADR-0004 rule 1).
ALTER TABLE "booking" ADD CONSTRAINT "booking_override_check"
    CHECK (("overrideReason" IS NULL AND "priceAmount" = "listPriceAmount")
        OR ("overrideReason" IS NOT NULL AND btrim("overrideReason") <> ''
            AND char_length("overrideReason") <= 200 AND "overrideReason" !~ '[[:cntrl:]]'));
ALTER TABLE "booking" ADD CONSTRAINT "booking_currency_check"
    CHECK ("currency" ~ '^[A-Z]{3}$');
ALTER TABLE "booking" ADD CONSTRAINT "booking_guest_check"
    CHECK (btrim("guestName") <> '' AND char_length("guestName") <= 100 AND "guestName" !~ '[[:cntrl:]]'
       AND char_length("guestPhone") <= 30 AND "guestPhone" ~ '^\+?[0-9][0-9 ()-]*$'
       AND ("guestEmail" IS NULL OR (char_length("guestEmail") <= 254 AND "guestEmail" LIKE '%_@_%')));
ALTER TABLE "booking" ADD CONSTRAINT "booking_text_check"
    CHECK (char_length("sourceNote") <= 120 AND "sourceNote" !~ '[[:cntrl:]]'
       AND char_length("notes") <= 1000
       AND "notes" !~ '[\x01-\x08\x0B\x0C\x0E-\x1F\x7F  ​‎‏‪-‮⁦-⁩]'
       AND btrim("serviceName") <> '' AND char_length("serviceName") <= 200);
ALTER TABLE "booking" ADD CONSTRAINT "booking_price_lines_check"
    CHECK (jsonb_typeof("priceLines") = 'array');
ALTER TABLE "booking_status_change" ADD CONSTRAINT "booking_status_change_reason_check"
    CHECK ("reason" IS NULL OR (char_length("reason") <= 200 AND "reason" !~ '[[:cntrl:]]'));
