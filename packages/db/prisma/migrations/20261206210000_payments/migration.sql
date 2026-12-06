
-- CreateEnum
CREATE TYPE "payment_kind" AS ENUM ('PAYMENT', 'REFUND');

-- CreateEnum
CREATE TYPE "payment_status" AS ENUM ('PENDING', 'SUCCEEDED', 'FAILED', 'CANCELLED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "payment_provider" AS ENUM ('MANUAL');

-- CreateEnum
CREATE TYPE "payment_method" AS ENUM ('CASH', 'GCASH', 'MAYA', 'BANK_TRANSFER', 'OTHER');

-- CreateTable
CREATE TABLE "payment" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "bookingId" UUID NOT NULL,
    "idempotencyKey" UUID NOT NULL,
    "kind" "payment_kind" NOT NULL,
    "status" "payment_status" NOT NULL,
    "provider" "payment_provider" NOT NULL DEFAULT 'MANUAL',
    "providerReference" TEXT,
    "method" "payment_method" NOT NULL,
    "amount" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "reference" TEXT NOT NULL DEFAULT '',
    "note" TEXT NOT NULL DEFAULT '',
    "receivedAt" TIMESTAMPTZ(3) NOT NULL,
    "recordedById" TEXT,
    "voidedAt" TIMESTAMPTZ(3),
    "voidedById" TEXT,
    "voidReason" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "payment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "payment_bookingId_organizationId_idx" ON "payment"("bookingId", "organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "payment_organizationId_idempotencyKey_key" ON "payment"("organizationId", "idempotencyKey");

-- AddForeignKey
ALTER TABLE "payment" ADD CONSTRAINT "payment_bookingId_organizationId_fkey" FOREIGN KEY ("bookingId", "organizationId") REFERENCES "booking"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment" ADD CONSTRAINT "payment_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment" ADD CONSTRAINT "payment_voidedById_fkey" FOREIGN KEY ("voidedById") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Prisma does not model CHECK constraints; added by hand. The API validates the same limits.
ALTER TABLE "payment" ADD CONSTRAINT "payment_amount_check"
    CHECK ("amount" BETWEEN 1 AND 1000000000);
ALTER TABLE "payment" ADD CONSTRAINT "payment_currency_check"
    CHECK ("currency" ~ '^[A-Z]{3}$');
ALTER TABLE "payment" ADD CONSTRAINT "payment_text_check"
    CHECK (char_length("reference") <= 100 AND "reference" !~ '[[:cntrl:]]'
       AND char_length("note") <= 500
       AND "note" !~ '[\x01-\x08\x0B\x0C\x0E-\x1F\x7F  ​‎‏‪-‮⁦-⁩]');
-- Recorded payments are confirmed when saved and have no gateway id.
ALTER TABLE "payment" ADD CONSTRAINT "payment_manual_check"
    CHECK ("provider" <> 'MANUAL' OR ("status" = 'SUCCEEDED' AND "providerReference" IS NULL));
-- A void has a time and a reason; only recorded payments are voided.
ALTER TABLE "payment" ADD CONSTRAINT "payment_void_check"
    CHECK (("voidedAt" IS NULL AND "voidedById" IS NULL AND "voidReason" IS NULL)
        OR ("voidedAt" IS NOT NULL AND "provider" = 'MANUAL' AND "voidReason" IS NOT NULL
            AND btrim("voidReason") <> '' AND char_length("voidReason") <= 200
            AND "voidReason" !~ '[[:cntrl:]]'));
