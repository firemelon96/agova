-- On-request bookings (ADR-0004 decision 3): a guest's request waits as PENDING for the
-- business's approval. Columns only: existing bookings are not requests.

-- AlterTable
ALTER TABLE "booking" ADD COLUMN "isRequest" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "approvedAt" TIMESTAMPTZ(3),
ADD COLUMN "approvedById" TEXT;

-- AddForeignKey
ALTER TABLE "booking" ADD CONSTRAINT "booking_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Prisma does not model CHECK constraints; added by hand.
-- Only a request is approved, and only an approved one names who approved it (the approver may
-- later be deleted, which clears the name and keeps the time).
ALTER TABLE "booking" ADD CONSTRAINT "booking_approval" CHECK (
    ("approvedAt" IS NULL OR "isRequest")
    AND ("approvedById" IS NULL OR "approvedAt" IS NOT NULL)
);
-- A request is answered by email, so it always has one (owner decision, 2026-12-08).
ALTER TABLE "booking" ADD CONSTRAINT "booking_request_email" CHECK (
    NOT "isRequest" OR "guestEmail" IS NOT NULL
);
