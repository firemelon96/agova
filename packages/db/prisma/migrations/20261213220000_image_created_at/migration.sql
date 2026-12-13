-- The hourly sweep of unused images (ADR-0018 decision 6) reads the oldest images of every
-- business by creation time; this index serves it. Adds an index only.
-- CreateIndex
CREATE INDEX "image_createdAt_idx" ON "image"("createdAt");
