-- A durable record of every change of an organization's payment account (owner decision,
-- 2026-12-07; ADR-0005). Never a key: the last 4 characters of the secret key.

-- CreateEnum
CREATE TYPE "gateway_change_action" AS ENUM ('CONNECTED', 'REPLACED', 'DISCONNECTED');

-- CreateTable
CREATE TABLE "gateway_change" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "action" "gateway_change_action" NOT NULL,
    "provider" "payment_provider" NOT NULL,
    "mode" "gateway_mode" NOT NULL,
    "secretKeyLast4" TEXT NOT NULL,
    "previousSecretKeyLast4" TEXT,
    "changedById" TEXT,
    "changedByName" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "gateway_change_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "gateway_change_organizationId_createdAt_idx" ON "gateway_change"("organizationId", "createdAt");

-- AddForeignKey
ALTER TABLE "gateway_change" ADD CONSTRAINT "gateway_change_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gateway_change" ADD CONSTRAINT "gateway_change_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- The last 4 characters only, and the previous key only for a replacement.
ALTER TABLE "gateway_change" ADD CONSTRAINT "gateway_change_last4_check"
  CHECK (char_length("secretKeyLast4") = 4
    AND ("previousSecretKeyLast4" IS NULL OR char_length("previousSecretKeyLast4") = 4));
ALTER TABLE "gateway_change" ADD CONSTRAINT "gateway_change_previous_check"
  CHECK (("action" = 'REPLACED') = ("previousSecretKeyLast4" IS NOT NULL));
ALTER TABLE "gateway_change" ADD CONSTRAINT "gateway_change_name_check"
  CHECK (char_length("changedByName") BETWEEN 1 AND 100);
