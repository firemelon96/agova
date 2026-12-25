-- Rental items out of use (ADR-0021 decisions 13-19): some of a rental's items taken out for a
-- repair or anything else. An outage holds hidden units as a booking does, so the one exclusion
-- constraint keeps both from having the same item. Existing holds are unchanged.

-- Wait at most 5 seconds for each lock, as 20261223090100_rentals does: on a timeout the
-- migration fails whole, and is run again when the API is quiet.
SET lock_timeout = '5s';

-- AlterTable
ALTER TABLE "rental_hold" ADD COLUMN     "outageId" UUID,
ALTER COLUMN "bookingId" DROP NOT NULL;

-- CreateTable
CREATE TABLE "rental_outage" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "serviceId" UUID NOT NULL,
    "unitCount" INTEGER NOT NULL,
    "startsAt" TIMESTAMPTZ(3) NOT NULL,
    "endsAt" TIMESTAMPTZ(3),
    "note" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rental_outage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "rental_outage_organizationId_idx" ON "rental_outage"("organizationId");

-- CreateIndex
CREATE INDEX "rental_outage_serviceId_organizationId_idx" ON "rental_outage"("serviceId", "organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "rental_outage_id_serviceId_organizationId_key" ON "rental_outage"("id", "serviceId", "organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "rental_hold_outageId_unitId_key" ON "rental_hold"("outageId", "unitId");

-- AddForeignKey
ALTER TABLE "rental_outage" ADD CONSTRAINT "rental_outage_serviceId_organizationId_fkey" FOREIGN KEY ("serviceId", "organizationId") REFERENCES "service"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_hold" ADD CONSTRAINT "rental_hold_outageId_serviceId_organizationId_fkey" FOREIGN KEY ("outageId", "serviceId", "organizationId") REFERENCES "rental_outage"("id", "serviceId", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;

-- Prisma does not model CHECK constraints or triggers; added by hand. The API checks the same
-- rules first.

-- 1-200 items, for a period that ends after it starts or has no end ("until further notice"),
-- with a one-line note of up to 200 characters.
ALTER TABLE "rental_outage" ADD CONSTRAINT "rental_outage_check" CHECK (
    "unitCount" BETWEEN 1 AND 200
    AND isfinite("startsAt")
    AND ("endsAt" IS NULL OR (isfinite("endsAt") AND "endsAt" > "startsAt"))
    AND char_length("note") <= 200 AND "note" !~ '[[:cntrl:]]'
);

-- A hold is a booking's or an outage's, never both and never neither.
ALTER TABLE "rental_hold" ADD CONSTRAINT "rental_hold_owner_check"
    CHECK (("bookingId" IS NULL) <> ("outageId" IS NULL));

-- As before, but an outage's hold may have no end.
ALTER TABLE "rental_hold" DROP CONSTRAINT "rental_hold_period_check";
ALTER TABLE "rental_hold" ADD CONSTRAINT "rental_hold_period_check" CHECK (
    NOT isempty("period") AND NOT lower_inf("period")
    AND (NOT upper_inf("period") OR "outageId" IS NOT NULL)
    AND lower_inc("period") AND NOT upper_inc("period")
);

-- A unit is held only for a booking that is pending or confirmed, or for an outage, for exactly
-- its period, and only while the unit is not removed. A hold never passes to another owner. The
-- rows are read FOR SHARE, as before.
CREATE OR REPLACE FUNCTION "rental_hold_booking_active"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    b_status "booking_status";
    starts timestamptz;
    ends timestamptz;
    u_removed timestamptz;
BEGIN
    IF TG_OP = 'UPDATE' AND (NEW."bookingId" IS DISTINCT FROM OLD."bookingId"
        OR NEW."outageId" IS DISTINCT FROM OLD."outageId") THEN
        RAISE EXCEPTION 'rental_hold: a hold does not pass to another booking or outage'
            USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."outageId" IS NOT NULL THEN
        SELECT "startsAt", "endsAt" INTO starts, ends
            FROM "rental_outage" WHERE "id" = NEW."outageId" FOR SHARE;
        -- tstzrange with a NULL end has no end.
        IF starts IS NULL OR NEW."period" IS DISTINCT FROM tstzrange(starts, ends, '[)') THEN
            RAISE EXCEPTION 'rental_hold: outage % does not exist, or its period differs',
                NEW."outageId" USING ERRCODE = 'check_violation';
        END IF;
    ELSE
        SELECT "status", "rentalStartsAt", "rentalEndsAt" INTO b_status, starts, ends
            FROM "booking" WHERE "id" = NEW."bookingId" FOR SHARE;
        IF b_status IS NULL OR b_status NOT IN ('PENDING', 'CONFIRMED')
            OR NEW."period" IS DISTINCT FROM tstzrange(starts, ends, '[)') THEN
            RAISE EXCEPTION 'rental_hold: booking % is not pending or confirmed, or its period differs',
                NEW."bookingId" USING ERRCODE = 'check_violation';
        END IF;
    END IF;
    SELECT "removedAt" INTO u_removed FROM "rental_unit" WHERE "id" = NEW."unitId" FOR SHARE;
    IF u_removed IS NOT NULL THEN
        RAISE EXCEPTION 'rental_hold: unit % is removed', NEW."unitId"
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$;

-- An outage always holds exactly as many units as it says, for exactly its period, checked when
-- its transaction commits. So ending one early must shorten its holds with it. Bookings have
-- "rental_holds_complete", which finds no booking for an outage's hold and passes.
CREATE FUNCTION "rental_outage_holds_complete"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    o_id uuid;
    o_count int;
    o_period tstzrange;
    held int;
    matching int;
BEGIN
    IF TG_TABLE_NAME = 'rental_hold' THEN
        o_id := CASE WHEN TG_OP = 'DELETE' THEN OLD."outageId" ELSE NEW."outageId" END;
    ELSE
        o_id := NEW."id";
    END IF;
    SELECT "unitCount", tstzrange("startsAt", "endsAt", '[)') INTO o_count, o_period
        FROM "rental_outage" WHERE "id" = o_id;
    -- Removed together with its holds.
    IF NOT FOUND THEN
        RETURN NULL;
    END IF;
    SELECT count(*), count(*) FILTER (WHERE "period" = o_period) INTO held, matching
        FROM "rental_hold" WHERE "outageId" = o_id;
    IF held <> o_count OR matching <> o_count THEN
        RAISE EXCEPTION 'rental_outage_holds_complete: outage % holds % of its % units, % for its period',
            o_id, held, o_count, matching USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER "rental_outage_holds_complete"
    AFTER INSERT OR UPDATE ON "rental_outage"
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION "rental_outage_holds_complete"();

-- Two triggers: a WHEN on both INSERT and DELETE can name neither NEW nor OLD.
CREATE CONSTRAINT TRIGGER "rental_hold_outage_complete_insert"
    AFTER INSERT ON "rental_hold"
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW WHEN (NEW."outageId" IS NOT NULL)
    EXECUTE FUNCTION "rental_outage_holds_complete"();

CREATE CONSTRAINT TRIGGER "rental_hold_outage_complete_delete"
    AFTER DELETE ON "rental_hold"
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW WHEN (OLD."outageId" IS NOT NULL)
    EXECUTE FUNCTION "rental_outage_holds_complete"();

-- An outage is not edited (decision 18): it can only end earlier than it said ("Back in use").
CREATE FUNCTION "rental_outage_fixed"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW."organizationId" IS DISTINCT FROM OLD."organizationId"
        OR NEW."serviceId" IS DISTINCT FROM OLD."serviceId"
        OR NEW."unitCount" IS DISTINCT FROM OLD."unitCount"
        OR NEW."startsAt" IS DISTINCT FROM OLD."startsAt"
        OR (NEW."endsAt" IS NULL AND OLD."endsAt" IS NOT NULL)
        OR NEW."endsAt" > OLD."endsAt" THEN
        RAISE EXCEPTION 'rental_outage_fixed: an outage can only end earlier'
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "rental_outage_fixed"
    BEFORE UPDATE ON "rental_outage"
    FOR EACH ROW EXECUTE FUNCTION "rental_outage_fixed"();

-- A unit with a hold not yet over cannot be removed. The end of a hold without one is NULL, not
-- later than now, so it is named here.
CREATE OR REPLACE FUNCTION "rental_unit_removable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM "rental_hold"
        WHERE "unitId" = NEW."id" AND (upper_inf("period") OR upper("period") > now())
    ) THEN
        RAISE EXCEPTION 'rental_unit_removable: unit % is held for a rental or an outage not yet over',
            NEW."id" USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$;

-- Outages belong to a rental, as units and rental bookings do.
CREATE OR REPLACE FUNCTION "rental_kind_matches"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    svc uuid;
    want_rental boolean;
BEGIN
    IF TG_TABLE_NAME = 'booking' THEN
        svc := NEW."rentalServiceId"; want_rental := true;
    ELSIF TG_TABLE_NAME IN ('rental_unit', 'rental_outage') THEN
        svc := NEW."serviceId"; want_rental := true;
    ELSE
        svc := NEW."serviceId"; want_rental := false;
    END IF;
    IF svc IS NOT NULL AND EXISTS (
        SELECT 1 FROM "service" WHERE "id" = svc AND (("kind" = 'RENTAL') <> want_rental)
    ) THEN
        RAISE EXCEPTION 'rental_kind_matches: service % is the wrong kind for %', svc, TG_TABLE_NAME
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "rental_outage_kind"
    BEFORE INSERT ON "rental_outage"
    FOR EACH ROW EXECUTE FUNCTION "rental_kind_matches"();
