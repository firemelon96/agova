-- CreateEnum
CREATE TYPE "service_status" AS ENUM ('DRAFT', 'PUBLISHED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "confirmation_mode" AS ENUM ('INSTANT', 'ON_REQUEST');

-- CreateEnum
CREATE TYPE "fee_collection" AS ENUM ('INCLUDED', 'PAY_ON_DAY');

-- AlterTable
ALTER TABLE "organization" ADD COLUMN     "currency" TEXT NOT NULL DEFAULT 'PHP';

-- CreateTable
CREATE TABLE "service" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "status" "service_status" NOT NULL DEFAULT 'DRAFT',
    "confirmationMode" "confirmation_mode" NOT NULL DEFAULT 'INSTANT',
    "durationMinutes" INTEGER NOT NULL,
    "defaultCapacity" INTEGER NOT NULL,
    "adultPrice" INTEGER NOT NULL,
    "childPrice" INTEGER,
    "infantPrice" INTEGER,
    "privatePrice" INTEGER,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "service_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "service_fee" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "serviceId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "collection" "fee_collection" NOT NULL,
    "position" INTEGER NOT NULL,

    CONSTRAINT "service_fee_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "service_organizationId_status_idx" ON "service"("organizationId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "service_id_organizationId_key" ON "service"("id", "organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "service_fee_serviceId_position_key" ON "service_fee"("serviceId", "position");

-- AddForeignKey
ALTER TABLE "service" ADD CONSTRAINT "service_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_fee" ADD CONSTRAINT "service_fee_serviceId_organizationId_fkey" FOREIGN KEY ("serviceId", "organizationId") REFERENCES "service"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;


-- Prisma does not model CHECK constraints; added by hand. The API validates the same limits
-- first (packages/validation, services).
ALTER TABLE "organization" ADD CONSTRAINT "organization_currency_check"
    CHECK ("currency" ~ '^[A-Z]{3}$');
ALTER TABLE "service" ADD CONSTRAINT "service_name_check"
    CHECK (btrim("name") <> '' AND char_length("name") <= 200 AND "name" !~ '[[:cntrl:]]');
-- Line breaks and tabs are allowed in descriptions; other control characters and invisible
-- direction marks are not.
ALTER TABLE "service" ADD CONSTRAINT "service_description_check"
    CHECK (char_length("description") <= 5000
       AND "description" !~ '[\x01-\x08\x0B\x0C\x0E-\x1F\x7F\u2028\u2029\u200B\u200E\u200F\u202A-\u202E\u2066-\u2069]');
ALTER TABLE "service" ADD CONSTRAINT "service_duration_check"
    CHECK ("durationMinutes" BETWEEN 1 AND 10080);
ALTER TABLE "service" ADD CONSTRAINT "service_capacity_check"
    CHECK ("defaultCapacity" BETWEEN 1 AND 500);
ALTER TABLE "service" ADD CONSTRAINT "service_prices_check"
    CHECK ("adultPrice" BETWEEN 0 AND 100000000
       AND ("childPrice" IS NULL OR "childPrice" BETWEEN 0 AND 100000000)
       AND ("infantPrice" IS NULL OR "infantPrice" BETWEEN 0 AND 100000000)
       AND ("privatePrice" IS NULL OR "privatePrice" BETWEEN 0 AND 100000000));
ALTER TABLE "service_fee" ADD CONSTRAINT "service_fee_name_check"
    CHECK (btrim("name") <> '' AND char_length("name") <= 100 AND "name" !~ '[[:cntrl:]]');
ALTER TABLE "service_fee" ADD CONSTRAINT "service_fee_amount_check"
    CHECK ("amount" BETWEEN 0 AND 100000000);
ALTER TABLE "service_fee" ADD CONSTRAINT "service_fee_position_check"
    CHECK ("position" BETWEEN 0 AND 9);
