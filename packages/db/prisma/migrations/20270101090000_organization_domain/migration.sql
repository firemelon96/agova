-- A business's own domain (ADR-0017 decision 8). Adds one type and one table only.
CREATE TYPE "DomainStatus" AS ENUM ('PENDING', 'VERIFIED', 'LIVE', 'OFF');

CREATE TABLE "organization_domain" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "hostname" TEXT NOT NULL,
    "withWww" BOOLEAN NOT NULL,
    "useWww" BOOLEAN NOT NULL DEFAULT false,
    "token" TEXT NOT NULL,
    "status" "DomainStatus" NOT NULL DEFAULT 'PENDING',
    "claimed" BOOLEAN NOT NULL DEFAULT false,
    "checks" JSONB,
    "lastCheckedAt" TIMESTAMPTZ(3),
    "liveAt" TIMESTAMPTZ(3),
    "offAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "organization_domain_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "organization_domain_hostname" CHECK (
      "hostname" = lower("hostname") AND "hostname" NOT LIKE 'www.%' AND length("hostname") BETWEEN 4 AND 240
    ),
    CONSTRAINT "organization_domain_www" CHECK ("withWww" OR NOT "useWww"),
    CONSTRAINT "organization_domain_claimed" CHECK ("claimed" = ("status" IN ('VERIFIED', 'LIVE'))),
    -- Only a domain that has been live can be live or switched off.
    CONSTRAINT "organization_domain_live" CHECK ("status" NOT IN ('LIVE', 'OFF') OR "liveAt" IS NOT NULL)
);

-- One domain per business.
CREATE UNIQUE INDEX "organization_domain_organizationId_key" ON "organization_domain"("organizationId");

-- One business per domain, among those that proved it is theirs.
CREATE UNIQUE INDEX "organization_domain_one_claim" ON "organization_domain"("hostname") WHERE ("claimed" = true);

ALTER TABLE "organization_domain" ADD CONSTRAINT "organization_domain_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
