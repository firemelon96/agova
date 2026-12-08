-- How a business presents itself on its public page (owner decision, 2026-12-08): contact
-- details, slogan, description, location, links and booking policies. One row per organization,
-- created on first save. Empty fields are stored as NULL.

-- CreateTable
CREATE TABLE "organization_profile" (
    "organizationId" UUID NOT NULL,
    "contactPhone" TEXT,
    "contactEmail" TEXT,
    "slogan" TEXT,
    "description" TEXT,
    "address" TEXT,
    "mapsUrl" TEXT,
    "facebookUrl" TEXT,
    "instagramUrl" TEXT,
    "websiteUrl" TEXT,
    "whatsappPhone" TEXT,
    "viberPhone" TEXT,
    "cancellationPolicy" TEXT,
    "whatToBring" TEXT,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "organization_profile_pkey" PRIMARY KEY ("organizationId")
);

-- AddForeignKey
ALTER TABLE "organization_profile" ADD CONSTRAINT "organization_profile_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Prisma does not model CHECK constraints; added by hand. The shared schema checks the same
-- limits, and that links are https on the expected sites.
ALTER TABLE "organization_profile" ADD CONSTRAINT "organization_profile_lengths" CHECK (
    char_length("contactPhone") BETWEEN 1 AND 30
    AND char_length("contactEmail") BETWEEN 3 AND 254
    AND char_length("slogan") BETWEEN 1 AND 120
    AND char_length("description") BETWEEN 1 AND 2000
    AND char_length("address") BETWEEN 1 AND 300
    AND char_length("mapsUrl") BETWEEN 1 AND 500
    AND char_length("facebookUrl") BETWEEN 1 AND 500
    AND char_length("instagramUrl") BETWEEN 1 AND 500
    AND char_length("websiteUrl") BETWEEN 1 AND 500
    AND char_length("whatsappPhone") BETWEEN 1 AND 30
    AND char_length("viberPhone") BETWEEN 1 AND 30
    AND char_length("cancellationPolicy") BETWEEN 1 AND 2000
    AND char_length("whatToBring") BETWEEN 1 AND 1000
);
ALTER TABLE "organization_profile" ADD CONSTRAINT "organization_profile_https_links" CHECK (
    "mapsUrl" LIKE 'https://%'
    AND "facebookUrl" LIKE 'https://%'
    AND "instagramUrl" LIKE 'https://%'
    AND "websiteUrl" LIKE 'https://%'
);
