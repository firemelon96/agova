-- Booking slice 3 (ADR-0004, ADR-0005): deposits paid online through each business's own PayMongo
-- account (PD-005, PD-006), gateway payment attempts, and webhook events processed once.
-- CreateEnum
CREATE TYPE "gateway_mode" AS ENUM ('TEST', 'LIVE');

-- AlterEnum
ALTER TYPE "payment_method" ADD VALUE 'CARD';

-- AlterEnum
ALTER TYPE "payment_provider" ADD VALUE 'PAYMONGO';

-- AlterTable
ALTER TABLE "booking" ADD COLUMN     "depositAmount" INTEGER;

-- AlterTable
ALTER TABLE "payment" ADD COLUMN     "checkoutUrl" TEXT,
ADD COLUMN     "expiresAt" TIMESTAMPTZ(3),
ALTER COLUMN "method" DROP NOT NULL,
ALTER COLUMN "receivedAt" DROP NOT NULL;

-- AlterTable
ALTER TABLE "service" ADD COLUMN     "depositPercent" INTEGER;

-- CreateTable
CREATE TABLE "organization_gateway" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "provider" "payment_provider" NOT NULL,
    "mode" "gateway_mode" NOT NULL,
    "publicKey" TEXT NOT NULL,
    "secretKeyCiphertext" TEXT NOT NULL,
    "secretKeyLast4" TEXT NOT NULL,
    "webhookId" TEXT NOT NULL,
    "webhookSecretCiphertext" TEXT NOT NULL,
    "connectedById" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "organization_gateway_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "webhook_event" (
    "id" UUID NOT NULL,
    "provider" "payment_provider" NOT NULL,
    "eventId" TEXT NOT NULL,
    "organizationId" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "receivedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processedAt" TIMESTAMPTZ(3),

    CONSTRAINT "webhook_event_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "organization_gateway_organizationId_key" ON "organization_gateway"("organizationId");

-- CreateIndex
CREATE INDEX "webhook_event_organizationId_idx" ON "webhook_event"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "webhook_event_provider_eventId_key" ON "webhook_event"("provider", "eventId");

-- CreateIndex
CREATE UNIQUE INDEX "payment_provider_providerReference_key" ON "payment"("provider", "providerReference");

-- AddForeignKey
ALTER TABLE "organization_gateway" ADD CONSTRAINT "organization_gateway_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organization_gateway" ADD CONSTRAINT "organization_gateway_connectedById_fkey" FOREIGN KEY ("connectedById") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "webhook_event" ADD CONSTRAINT "webhook_event_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;



-- Prisma does not model CHECK constraints; added by hand. The API validates the same rules.

-- A deposit is part of the price: 1-100 percent (PD-004).
ALTER TABLE "service" ADD CONSTRAINT "service_deposit_check"
    CHECK ("depositPercent" IS NULL OR "depositPercent" BETWEEN 1 AND 100);
-- What the guest pays online is at least a centavo and never more than the price; fees paid on
-- the day are not part of it.
ALTER TABLE "booking" ADD CONSTRAINT "booking_deposit_check"
    CHECK ("depositAmount" IS NULL OR "depositAmount" BETWEEN 1 AND "priceAmount");
-- Money that arrived has a method and a time; only a gateway attempt not paid yet lacks them.
-- (Recorded payments are always SUCCEEDED: payment_manual_check.)
ALTER TABLE "payment" ADD CONSTRAINT "payment_paid_check"
    CHECK ("status" <> 'SUCCEEDED' OR ("method" IS NOT NULL AND "receivedAt" IS NOT NULL));
-- Gateway rows are payments (refunds are made in the gateway's dashboard and recorded by hand
-- for now); only they have a checkout and an end time.
ALTER TABLE "payment" ADD CONSTRAINT "payment_gateway_check"
    CHECK (("provider" = 'MANUAL' AND "checkoutUrl" IS NULL AND "expiresAt" IS NULL)
        OR ("provider" <> 'MANUAL' AND "kind" = 'PAYMENT'));
ALTER TABLE "payment" ADD CONSTRAINT "payment_gateway_text_check"
    CHECK (("providerReference" IS NULL OR char_length("providerReference") BETWEEN 1 AND 200)
       AND ("checkoutUrl" IS NULL OR char_length("checkoutUrl") BETWEEN 1 AND 2000));

ALTER TABLE "organization_gateway" ADD CONSTRAINT "organization_gateway_text_check"
    CHECK (char_length("secretKeyLast4") = 4
       AND char_length("publicKey") BETWEEN 1 AND 200
       AND char_length("webhookId") BETWEEN 1 AND 200
       AND char_length("secretKeyCiphertext") BETWEEN 1 AND 2000
       AND char_length("webhookSecretCiphertext") BETWEEN 1 AND 2000
       AND "provider" <> 'MANUAL');

ALTER TABLE "webhook_event" ADD CONSTRAINT "webhook_event_text_check"
    CHECK (char_length("eventId") BETWEEN 1 AND 200 AND char_length("type") BETWEEN 1 AND 100
       AND "provider" <> 'MANUAL');
