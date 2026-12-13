-- Images on Cloudflare R2 (ADR-0018): stored images, and a trip's photos in order. Adds tables only.
-- CreateTable
CREATE TABLE "image" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "bytes" INTEGER NOT NULL,
    "uploadedById" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "image_pkey" PRIMARY KEY ("id"),
    -- The API's copy is at most 2,000 px on its long side, from an upload of at most 10 MB.
    CONSTRAINT "image_size" CHECK ("width" BETWEEN 1 AND 2000 AND "height" BETWEEN 1 AND 2000 AND "bytes" BETWEEN 1 AND 10485760)
);

-- CreateTable
CREATE TABLE "service_photo" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "serviceId" UUID NOT NULL,
    "imageId" UUID NOT NULL,
    "position" INTEGER NOT NULL,

    CONSTRAINT "service_photo_pkey" PRIMARY KEY ("id"),
    -- At most 10 photos a trip (owner decision): positions 0 to 9, each once.
    CONSTRAINT "service_photo_position" CHECK ("position" BETWEEN 0 AND 9)
);

-- CreateIndex
CREATE UNIQUE INDEX "image_key_key" ON "image"("key");

-- CreateIndex
CREATE INDEX "image_organizationId_createdAt_idx" ON "image"("organizationId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "image_id_organizationId_key" ON "image"("id", "organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "service_photo_imageId_organizationId_key" ON "service_photo"("imageId", "organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "service_photo_serviceId_position_key" ON "service_photo"("serviceId", "position");

-- AddForeignKey
ALTER TABLE "image" ADD CONSTRAINT "image_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "image" ADD CONSTRAINT "image_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_photo" ADD CONSTRAINT "service_photo_serviceId_organizationId_fkey" FOREIGN KEY ("serviceId", "organizationId") REFERENCES "service"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_photo" ADD CONSTRAINT "service_photo_imageId_organizationId_fkey" FOREIGN KEY ("imageId", "organizationId") REFERENCES "image"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;

