-- AlterTable
ALTER TABLE "membership" ADD COLUMN     "addedById" TEXT;

-- CreateIndex
CREATE INDEX "membership_addedById_createdAt_idx" ON "membership"("addedById", "createdAt");

-- AddForeignKey
ALTER TABLE "membership" ADD CONSTRAINT "membership_addedById_fkey" FOREIGN KEY ("addedById") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;
