-- A webhook event is stored once per organization, not once overall: two organizations connected
-- to the same PayMongo account each receive the same event id at their own address (ADR-0005
-- part 5). The new unique index starts with "organizationId", so it also replaces that index.
DROP INDEX "webhook_event_provider_eventId_key";
DROP INDEX "webhook_event_organizationId_idx";
CREATE UNIQUE INDEX "webhook_event_organizationId_provider_eventId_key" ON "webhook_event"("organizationId", "provider", "eventId");
