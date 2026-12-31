-- A trip's highlight video (ADR-0018 decision 9): stored videos, and the one each trip shows with
-- its still picture. Adds tables only.
-- CreateTable
CREATE TABLE "video" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "durationMs" INTEGER NOT NULL,
    "bytes" INTEGER NOT NULL,
    "uploadedById" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "video_pkey" PRIMARY KEY ("id"),
    -- At most 30 seconds (owner decision; half a second over is allowed for frame rounding), 10 MB.
    CONSTRAINT "video_size" CHECK ("durationMs" BETWEEN 1 AND 30500 AND "bytes" BETWEEN 1 AND 10485760)
);

-- CreateTable
CREATE TABLE "service_video" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "serviceId" UUID NOT NULL,
    "videoId" UUID NOT NULL,
    "posterId" UUID NOT NULL,

    CONSTRAINT "service_video_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "video_key_key" ON "video"("key");

-- CreateIndex
CREATE INDEX "video_createdAt_idx" ON "video"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "video_id_organizationId_key" ON "video"("id", "organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "service_video_serviceId_organizationId_key" ON "service_video"("serviceId", "organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "service_video_videoId_organizationId_key" ON "service_video"("videoId", "organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "service_video_posterId_organizationId_key" ON "service_video"("posterId", "organizationId");

-- AddForeignKey
ALTER TABLE "video" ADD CONSTRAINT "video_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "video" ADD CONSTRAINT "video_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_video" ADD CONSTRAINT "service_video_serviceId_organizationId_fkey" FOREIGN KEY ("serviceId", "organizationId") REFERENCES "service"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_video" ADD CONSTRAINT "service_video_videoId_organizationId_fkey" FOREIGN KEY ("videoId", "organizationId") REFERENCES "video"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_video" ADD CONSTRAINT "service_video_posterId_organizationId_fkey" FOREIGN KEY ("posterId", "organizationId") REFERENCES "image"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;
