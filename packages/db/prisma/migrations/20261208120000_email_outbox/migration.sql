-- Security warning emails with retries (owner decision, 2026-12-08; ADR-0005): saved in the same
-- transaction as the change they report, sent for up to 24 hours.

-- CreateEnum
CREATE TYPE "email_outbox_kind" AS ENUM ('GATEWAY_CHANGE', 'ADMIN_CHANGE');

-- CreateEnum
CREATE TYPE "email_outbox_status" AS ENUM ('PENDING', 'SENT', 'FAILED');

-- CreateTable
CREATE TABLE "email_outbox" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "kind" "email_outbox_kind" NOT NULL,
    "toAddress" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "status" "email_outbox_status" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastError" TEXT,
    "sentAt" TIMESTAMPTZ(3),
    "failedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "email_outbox_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "email_outbox_status_nextAttemptAt_idx" ON "email_outbox"("status", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "email_outbox_organizationId_idx" ON "email_outbox"("organizationId");

-- AddForeignKey
ALTER TABLE "email_outbox" ADD CONSTRAINT "email_outbox_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- A sent row has its time, a given-up row its time, and nothing else does.
ALTER TABLE "email_outbox" ADD CONSTRAINT "email_outbox_status_check"
  CHECK (("status" = 'SENT') = ("sentAt" IS NOT NULL)
    AND ("status" = 'FAILED') = ("failedAt" IS NOT NULL));
ALTER TABLE "email_outbox" ADD CONSTRAINT "email_outbox_attempts_check"
  CHECK ("attempts" >= 0);
-- One recipient, and a subject on one line.
ALTER TABLE "email_outbox" ADD CONSTRAINT "email_outbox_address_check"
  CHECK (char_length("toAddress") BETWEEN 3 AND 320 AND "toAddress" !~ '[\s,;<>]');
ALTER TABLE "email_outbox" ADD CONSTRAINT "email_outbox_subject_check"
  CHECK (char_length("subject") BETWEEN 1 AND 300 AND "subject" !~ '[\r\n]');
