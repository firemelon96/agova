-- CreateEnum
CREATE TYPE "member_email_kind" AS ENUM ('ADDED', 'INVITATION_RESENT');

-- CreateTable
CREATE TABLE "member_email_event" (
    "id" UUID NOT NULL,
    "actorUserId" TEXT NOT NULL,
    "organizationId" UUID NOT NULL,
    "targetEmail" TEXT NOT NULL,
    "kind" "member_email_kind" NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "member_email_event_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "member_email_event_actorUserId_createdAt_idx" ON "member_email_event"("actorUserId", "createdAt");

-- CreateIndex
CREATE INDEX "member_email_event_targetEmail_createdAt_idx" ON "member_email_event"("targetEmail", "createdAt");

-- AddForeignKey
ALTER TABLE "member_email_event" ADD CONSTRAINT "member_email_event_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
