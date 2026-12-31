-- A business features one trip, shown first on its page (owner decision 2026-12-31, ADR-0017
-- decision 9). Nothing is featured until an owner or admin chooses a trip.
ALTER TABLE "service" ADD COLUMN "featured" BOOLEAN NOT NULL DEFAULT false;

-- At most one per organization.
CREATE UNIQUE INDEX "service_one_featured" ON "service"("organizationId") WHERE ("featured" = true);

-- Only a published trip: archiving one ends its feature in the same change.
ALTER TABLE "service"
  ADD CONSTRAINT "service_featured_published" CHECK (NOT "featured" OR "status" = 'PUBLISHED');
