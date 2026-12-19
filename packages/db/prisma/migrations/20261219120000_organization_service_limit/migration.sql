-- How many services a business may have, drafts and published ones (archived ones do not count),
-- owner decision 2026-12-19 for the pilot. Every business starts with 5; only the operator
-- command org:set-service-limit changes it. SERVICES_PER_ORGANIZATION_MAX (200, archived ones
-- included) stays the hard ceiling.
ALTER TABLE "organization" ADD COLUMN "serviceLimit" INTEGER NOT NULL DEFAULT 5;

ALTER TABLE "organization" ADD CONSTRAINT "organization_service_limit_check"
    CHECK ("serviceLimit" BETWEEN 0 AND 200);
