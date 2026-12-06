-- CreateEnum
CREATE TYPE "departure_status" AS ENUM ('SCHEDULED', 'CANCELLED');

-- CreateTable
CREATE TABLE "departure" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "serviceId" UUID NOT NULL,
    "startsAt" TIMESTAMPTZ(3) NOT NULL,
    "capacity" INTEGER NOT NULL,
    "seatsTaken" INTEGER NOT NULL DEFAULT 0,
    "isPrivate" BOOLEAN NOT NULL DEFAULT false,
    "status" "departure_status" NOT NULL DEFAULT 'SCHEDULED',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "departure_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "departure_organizationId_startsAt_idx" ON "departure"("organizationId", "startsAt");

-- CreateIndex
CREATE UNIQUE INDEX "departure_id_organizationId_key" ON "departure"("id", "organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "departure_one_per_start" ON "departure"("serviceId", "startsAt") WHERE ("status" = 'SCHEDULED');

-- AddForeignKey
ALTER TABLE "departure" ADD CONSTRAINT "departure_serviceId_organizationId_fkey" FOREIGN KEY ("serviceId", "organizationId") REFERENCES "service"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;


-- Prisma does not model CHECK constraints; added by hand. The API validates the same limits.
-- seats_taken can never exceed the capacity: the last line of defence against overbooking.
ALTER TABLE "departure" ADD CONSTRAINT "departure_capacity_check"
    CHECK ("capacity" BETWEEN 1 AND 500);
ALTER TABLE "departure" ADD CONSTRAINT "departure_seats_check"
    CHECK ("seatsTaken" >= 0 AND "seatsTaken" <= "capacity");
-- A private departure has all of its seats taken.
ALTER TABLE "departure" ADD CONSTRAINT "departure_private_check"
    CHECK (NOT "isPrivate" OR "seatsTaken" = "capacity");
