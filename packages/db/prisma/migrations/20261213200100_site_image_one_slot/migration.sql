-- A website picture fills one slot a copy (ADR-0018 decision 8): removing it from one slot can
-- never take another's with it. The unique index, led by imageId, also serves the sweep's lookup,
-- so it replaces the plain one. site_image is new and holds no shared data yet.
-- DropIndex
DROP INDEX "site_image_imageId_idx";

-- CreateIndex
CREATE UNIQUE INDEX "site_image_imageId_copy_key" ON "site_image"("imageId", "copy");
