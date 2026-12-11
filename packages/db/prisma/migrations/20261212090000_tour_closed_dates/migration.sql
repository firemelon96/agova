-- Tours open by default (ADR-0015): the weekdays a tour runs and the dates it is closed.

-- AlterTable
ALTER TABLE "service" ADD COLUMN     "operatingWeekdays" INTEGER[] DEFAULT ARRAY[1, 2, 3, 4, 5, 6, 7]::INTEGER[];

-- CreateTable
CREATE TABLE "service_closed_date" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "serviceId" UUID NOT NULL,
    "date" DATE NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "service_closed_date_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "service_closed_date_organizationId_date_idx" ON "service_closed_date"("organizationId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "service_closed_date_serviceId_date_key" ON "service_closed_date"("serviceId", "date");

-- AddForeignKey
ALTER TABLE "service_closed_date" ADD CONSTRAINT "service_closed_date_serviceId_organizationId_fkey" FOREIGN KEY ("serviceId", "organizationId") REFERENCES "service"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;

-- Prisma does not model CHECK constraints; added by hand. The API checks the same rules first.
-- Prisma maps scalar lists to nullable arrays, so the check also keeps the column filled:
-- one to seven distinct ISO weekdays (1 Monday to 7 Sunday).
ALTER TABLE "service" ADD CONSTRAINT "service_operating_weekdays_check" CHECK (
  "operatingWeekdays" IS NOT NULL
  AND cardinality("operatingWeekdays") BETWEEN 1 AND 7
  AND "operatingWeekdays" <@ ARRAY[1, 2, 3, 4, 5, 6, 7]
  AND array_position("operatingWeekdays", NULL) IS NULL
);

ALTER TABLE "service_closed_date" ADD CONSTRAINT "service_closed_date_note_check" CHECK (
  char_length("note") <= 200
);
