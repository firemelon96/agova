-- A business's website from a preset (ADR-0017): its draft and published copies.
CREATE TABLE "organization_site" (
    "organizationId" UUID NOT NULL,
    "draft" JSONB NOT NULL,
    "published" JSONB,
    "live" BOOLEAN NOT NULL DEFAULT false,
    "publishedAt" TIMESTAMPTZ(3),
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "organization_site_pkey" PRIMARY KEY ("organizationId"),
    -- Only a published copy can show.
    CONSTRAINT "organization_site_live_needs_published" CHECK (NOT "live" OR ("published" IS NOT NULL AND "publishedAt" IS NOT NULL))
);

ALTER TABLE "organization_site" ADD CONSTRAINT "organization_site_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
