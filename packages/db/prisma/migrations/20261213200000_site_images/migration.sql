-- The website's logo, cover and about photo (ADR-0018 decision 8), in the draft and the published
-- copy. Adds two enums and a table only.
-- CreateEnum
CREATE TYPE "site_copy" AS ENUM ('DRAFT', 'PUBLISHED');

-- CreateEnum
CREATE TYPE "site_image_slot" AS ENUM ('LOGO', 'COVER', 'ABOUT');

-- CreateTable
CREATE TABLE "site_image" (
    "organizationId" UUID NOT NULL,
    "copy" "site_copy" NOT NULL,
    "slot" "site_image_slot" NOT NULL,
    "imageId" UUID NOT NULL,

    CONSTRAINT "site_image_pkey" PRIMARY KEY ("organizationId","copy","slot")
);

-- CreateIndex
CREATE INDEX "site_image_imageId_idx" ON "site_image"("imageId");

-- AddForeignKey
ALTER TABLE "site_image" ADD CONSTRAINT "site_image_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "site_image" ADD CONSTRAINT "site_image_imageId_organizationId_fkey" FOREIGN KEY ("imageId", "organizationId") REFERENCES "image"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;
