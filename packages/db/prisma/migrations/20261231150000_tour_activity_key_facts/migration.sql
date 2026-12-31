-- What guests do on a tour and up to four short facts about it (owner decision 2026-12-31,
-- ADR-0014 decision 10). Information only; existing tours have neither.
CREATE TYPE "tour_activity" AS ENUM ('ISLAND_HOPPING', 'DIVING', 'SNORKELLING', 'FREEDIVING', 'TREKKING', 'WILDLIFE', 'CITY_AND_CULTURE', 'FISHING', 'WATER_SPORTS', 'EXPEDITION');

ALTER TABLE "service" ADD COLUMN "activity" "tour_activity",
ADD COLUMN "keyFacts" TEXT[] DEFAULT ARRAY[]::TEXT[];

ALTER TABLE "service"
  ADD CONSTRAINT "service_key_facts_check" CHECK ("keyFacts" IS NOT NULL AND cardinality("keyFacts") <= 4);
