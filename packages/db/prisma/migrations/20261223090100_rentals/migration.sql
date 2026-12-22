-- Rentals (ADR-0021), part 2: a rental's settings on the service, rental bookings, and the
-- hidden numbered units each booking holds over its period. A booking now has a departure or a
-- rental period, never both. Existing services and bookings are unchanged.

-- Wait at most 5 seconds for each lock instead of queueing every booking behind a long
-- transaction (the hold sweeper's runs up to 30 s): on a timeout the migration fails whole, and
-- is run again when the API is quiet.
SET lock_timeout = '5s';

-- btree_gist lets one exclusion constraint compare a unit (=) and a period (&&). A trusted
-- extension: the database owner can create it.
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- CreateEnum
CREATE TYPE "rental_period_unit" AS ENUM ('HOUR', 'DAY');

-- AlterTable
ALTER TABLE "service" ADD COLUMN     "closesAtMinute" INTEGER,
ADD COLUMN     "dailyPrice" INTEGER,
ADD COLUMN     "guestsPerUnit" INTEGER,
ADD COLUMN     "heldAtPickup" TEXT,
ADD COLUMN     "hourlyPrice" INTEGER,
ADD COLUMN     "minDays" INTEGER,
ADD COLUMN     "minHours" INTEGER,
ADD COLUMN     "opensAtMinute" INTEGER,
ADD COLUMN     "rentalPlace" TEXT;

-- AlterTable
ALTER TABLE "booking" ADD COLUMN     "rentalEndsAt" TIMESTAMPTZ(3),
ADD COLUMN     "rentalPeriodUnit" "rental_period_unit",
ADD COLUMN     "rentalServiceId" UUID,
ADD COLUMN     "rentalStartsAt" TIMESTAMPTZ(3),
ADD COLUMN     "rentalUnitCount" INTEGER,
ALTER COLUMN "departureId" DROP NOT NULL;

-- CreateTable
CREATE TABLE "rental_unit" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "serviceId" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "removedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rental_unit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rental_hold" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "serviceId" UUID NOT NULL,
    "bookingId" UUID NOT NULL,
    "unitId" UUID NOT NULL,
    "period" tstzrange NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rental_hold_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "rental_unit_organizationId_idx" ON "rental_unit"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "rental_unit_id_organizationId_key" ON "rental_unit"("id", "organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "rental_unit_id_serviceId_organizationId_key" ON "rental_unit"("id", "serviceId", "organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "rental_unit_serviceId_number_key" ON "rental_unit"("serviceId", "number");

-- CreateIndex
CREATE INDEX "rental_hold_organizationId_idx" ON "rental_hold"("organizationId");

-- CreateIndex
CREATE INDEX "rental_hold_serviceId_idx" ON "rental_hold"("serviceId");

-- CreateIndex
CREATE UNIQUE INDEX "rental_hold_bookingId_unitId_key" ON "rental_hold"("bookingId", "unitId");

-- CreateIndex
CREATE INDEX "booking_rentalServiceId_organizationId_idx" ON "booking"("rentalServiceId", "organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "booking_id_rentalServiceId_organizationId_key" ON "booking"("id", "rentalServiceId", "organizationId");

-- AddForeignKey
ALTER TABLE "booking" ADD CONSTRAINT "booking_rentalServiceId_organizationId_fkey" FOREIGN KEY ("rentalServiceId", "organizationId") REFERENCES "service"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_unit" ADD CONSTRAINT "rental_unit_serviceId_organizationId_fkey" FOREIGN KEY ("serviceId", "organizationId") REFERENCES "service"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_hold" ADD CONSTRAINT "rental_hold_bookingId_serviceId_organizationId_fkey" FOREIGN KEY ("bookingId", "serviceId", "organizationId") REFERENCES "booking"("id", "rentalServiceId", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_hold" ADD CONSTRAINT "rental_hold_unitId_serviceId_organizationId_fkey" FOREIGN KEY ("unitId", "serviceId", "organizationId") REFERENCES "rental_unit"("id", "serviceId", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Prisma does not model CHECK or EXCLUDE constraints or triggers; added by hand. The API checks
-- the same rules first.

-- A tour or a rental has no route. A transfer has both ends of its route (one line, up to 100
-- characters), is never a package, and has no departure periods, itinerary or inclusions
-- (ADR-0020). Replaces the check of 20261222100000_transfers, which named only tours and let a
-- transfer's route be NULL (a NULL check passes).
ALTER TABLE "service" DROP CONSTRAINT "service_route_check";
ALTER TABLE "service" ADD CONSTRAINT "service_route_check" CHECK (
    ("kind" IN ('TOUR', 'RENTAL') AND "routeFrom" IS NULL AND "routeTo" IS NULL)
    OR ("kind" = 'TRANSFER'
        AND "routeFrom" IS NOT NULL AND btrim("routeFrom") <> ''
        AND char_length("routeFrom") <= 100 AND "routeFrom" !~ '[[:cntrl:]]'
        AND "routeTo" IS NOT NULL AND btrim("routeTo") <> ''
        AND char_length("routeTo") <= 100 AND "routeTo" !~ '[[:cntrl:]]'
        AND "tourType" = 'DAY'
        AND jsonb_array_length("departurePeriods") = 0
        AND jsonb_array_length("itinerary") = 0
        AND jsonb_array_length("inclusions") = 0)
);

-- A rental has no per-person or private prices: its own prices are in service_rental_check.
ALTER TABLE "service" DROP CONSTRAINT "service_modes_check";
ALTER TABLE "service" ADD CONSTRAINT "service_modes_check" CHECK (
    "kind" = 'RENTAL'
    OR ("joinerEnabled" AND "adultPrice" IS NOT NULL)
    OR (NOT "joinerEnabled"
        AND ("privatePrice" IS NOT NULL OR jsonb_array_length("privateTiers") > 0)
        AND "adultPrice" IS NULL AND "childPrice" IS NULL AND "infantPrice" IS NULL)
);

-- Only a rental has rental settings. A rental (ADR-0021 decision 5) has 1-200 items
-- (defaultCapacity), takes 1-20 guests each, is rented by the hour, the day or both (each with a
-- price and a shortest rental: 1-24 hours, 1-7 days), opens and closes on the half hour with an
-- hour rental fitting between, has a pick-up place and maybe a "held at pick-up" line (one line,
-- up to 200 characters), and nothing of a tour: no per-person, private or package details. Its
-- durationMinutes is its shortest rental. Every column is tested IS NOT NULL first: a check
-- whose result is NULL passes.
ALTER TABLE "service" ADD CONSTRAINT "service_rental_check" CHECK (
    ("kind" <> 'RENTAL'
        AND "guestsPerUnit" IS NULL AND "hourlyPrice" IS NULL AND "dailyPrice" IS NULL
        AND "minHours" IS NULL AND "minDays" IS NULL
        AND "opensAtMinute" IS NULL AND "closesAtMinute" IS NULL
        AND "rentalPlace" IS NULL AND "heldAtPickup" IS NULL)
    OR ("kind" = 'RENTAL'
        AND "defaultCapacity" BETWEEN 1 AND 200
        AND "guestsPerUnit" IS NOT NULL AND "guestsPerUnit" BETWEEN 1 AND 20
        AND ("hourlyPrice" IS NOT NULL OR "dailyPrice" IS NOT NULL)
        AND ("hourlyPrice" IS NULL) = ("minHours" IS NULL)
        AND ("dailyPrice" IS NULL) = ("minDays" IS NULL)
        AND ("hourlyPrice" IS NULL OR "hourlyPrice" BETWEEN 0 AND 100000000)
        AND ("dailyPrice" IS NULL OR "dailyPrice" BETWEEN 0 AND 100000000)
        AND ("minHours" IS NULL OR "minHours" BETWEEN 1 AND 24)
        AND ("minDays" IS NULL OR "minDays" BETWEEN 1 AND 7)
        AND "opensAtMinute" IS NOT NULL AND "opensAtMinute" BETWEEN 0 AND 1410
        AND "opensAtMinute" % 30 = 0
        AND "closesAtMinute" IS NOT NULL AND "closesAtMinute" BETWEEN 30 AND 1440
        AND "closesAtMinute" % 30 = 0
        AND "closesAtMinute" > "opensAtMinute"
        AND ("minHours" IS NULL OR "minHours" * 60 <= "closesAtMinute" - "opensAtMinute")
        AND "rentalPlace" IS NOT NULL AND btrim("rentalPlace") <> ''
        AND char_length("rentalPlace") <= 200 AND "rentalPlace" !~ '[[:cntrl:]]'
        AND ("heldAtPickup" IS NULL
            OR (btrim("heldAtPickup") <> '' AND char_length("heldAtPickup") <= 200
                AND "heldAtPickup" !~ '[[:cntrl:]]'))
        AND "durationMinutes" = CASE WHEN "minHours" IS NOT NULL THEN "minHours" * 60
                                     ELSE "minDays" * 1440 END
        AND "tourType" = 'DAY'
        AND "adultPrice" IS NULL AND "childPrice" IS NULL AND "infantPrice" IS NULL
        AND "privatePrice" IS NULL AND jsonb_array_length("privateTiers") = 0
        AND jsonb_array_length("departurePeriods") = 0
        AND jsonb_array_length("itinerary") = 0
        AND jsonb_array_length("inclusions") = 0)
);

-- A booking is on a departure, or of a rental's items over a period, never both and never
-- neither (ADR-0021). A rental booking holds 1-200 items for a period that ends after it starts,
-- is never private and has no transfer places.
ALTER TABLE "booking" ADD CONSTRAINT "booking_item_check" CHECK (
    ("departureId" IS NOT NULL
        AND "rentalServiceId" IS NULL AND "rentalStartsAt" IS NULL AND "rentalEndsAt" IS NULL
        AND "rentalUnitCount" IS NULL AND "rentalPeriodUnit" IS NULL)
    OR ("departureId" IS NULL
        AND "rentalServiceId" IS NOT NULL
        AND "rentalStartsAt" IS NOT NULL AND "rentalEndsAt" IS NOT NULL
        AND "rentalEndsAt" > "rentalStartsAt"
        AND "rentalUnitCount" IS NOT NULL AND "rentalUnitCount" BETWEEN 1 AND 200
        AND "rentalPeriodUnit" IS NOT NULL
        AND NOT "isPrivate" AND "pickupPlace" IS NULL AND "dropoffPlace" IS NULL)
);

ALTER TABLE "rental_unit" ADD CONSTRAINT "rental_unit_number_check"
    CHECK ("number" BETWEEN 1 AND 200);

-- A hold's period is a finite, non-empty, half-open range: from pick-up, up to the return.
ALTER TABLE "rental_hold" ADD CONSTRAINT "rental_hold_period_check" CHECK (
    NOT isempty("period") AND NOT lower_inf("period") AND NOT upper_inf("period")
    AND lower_inc("period") AND NOT upper_inc("period")
);

-- The rule rentals rest on (ADR-0021 option A): one unit is never held twice at overlapping
-- times. Half-open ranges touch without overlapping, so an item due back at 13:00 can go out
-- again at 13:00 (decision 3).
ALTER TABLE "rental_hold" ADD CONSTRAINT "rental_hold_no_overlap"
    EXCLUDE USING gist ("unitId" WITH =, "period" WITH &&);

-- A unit is held only for a booking that is pending or confirmed, for exactly the booking's
-- period, and only while the unit is not removed. The booking and the unit are read FOR SHARE,
-- so a hold being placed and the booking expiring, or the unit being removed, wait for each
-- other instead of leaving a hold behind.
CREATE FUNCTION "rental_hold_booking_active"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    b_status "booking_status";
    b_starts timestamptz;
    b_ends timestamptz;
    u_removed timestamptz;
BEGIN
    SELECT "status", "rentalStartsAt", "rentalEndsAt" INTO b_status, b_starts, b_ends
        FROM "booking" WHERE "id" = NEW."bookingId" FOR SHARE;
    IF b_status IS NULL OR b_status NOT IN ('PENDING', 'CONFIRMED')
        OR NEW."period" IS DISTINCT FROM tstzrange(b_starts, b_ends, '[)') THEN
        RAISE EXCEPTION 'rental_hold: booking % is not pending or confirmed, or its period differs',
            NEW."bookingId" USING ERRCODE = 'check_violation';
    END IF;
    SELECT "removedAt" INTO u_removed FROM "rental_unit" WHERE "id" = NEW."unitId" FOR SHARE;
    IF u_removed IS NOT NULL THEN
        RAISE EXCEPTION 'rental_hold: unit % is removed', NEW."unitId"
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "rental_hold_booking_active"
    BEFORE INSERT OR UPDATE ON "rental_hold"
    FOR EACH ROW EXECUTE FUNCTION "rental_hold_booking_active"();

-- A booking that is cancelled or expires frees its units in the same transaction, whichever
-- code changed its status (ADR-0021 decision 9). Completed and no-show bookings keep their past
-- holds.
CREATE FUNCTION "booking_release_rental_holds"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    DELETE FROM "rental_hold" WHERE "bookingId" = NEW."id";
    RETURN NULL;
END;
$$;

CREATE TRIGGER "booking_release_rental_holds"
    AFTER UPDATE OF "status" ON "booking"
    FOR EACH ROW
    WHEN (NEW."status" IN ('CANCELLED', 'EXPIRED') AND OLD."status" IS DISTINCT FROM NEW."status")
    EXECUTE FUNCTION "booking_release_rental_holds"();

-- A pending or confirmed rental booking holds exactly as many units as it says, checked when
-- its transaction commits: the booking and its holds are written together. So a booking
-- brought back from EXPIRED (a late payment) must hold its units again first.
CREATE FUNCTION "rental_holds_complete"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    b_id uuid;
    b_status "booking_status";
    b_count int;
    held int;
BEGIN
    IF TG_TABLE_NAME = 'rental_hold' THEN
        b_id := CASE WHEN TG_OP = 'DELETE' THEN OLD."bookingId" ELSE NEW."bookingId" END;
    ELSE
        b_id := NEW."id";
    END IF;
    SELECT "status", "rentalUnitCount" INTO b_status, b_count
        FROM "booking" WHERE "id" = b_id AND "rentalServiceId" IS NOT NULL;
    IF b_status IN ('PENDING', 'CONFIRMED') THEN
        SELECT count(*) INTO held FROM "rental_hold" WHERE "bookingId" = b_id;
        IF held <> b_count THEN
            RAISE EXCEPTION 'rental_holds_complete: booking % holds % of its % units',
                b_id, held, b_count USING ERRCODE = 'check_violation';
        END IF;
    END IF;
    RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER "booking_rental_holds_complete"
    AFTER INSERT OR UPDATE ON "booking"
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW WHEN (NEW."rentalServiceId" IS NOT NULL)
    EXECUTE FUNCTION "rental_holds_complete"();

CREATE CONSTRAINT TRIGGER "rental_hold_holds_complete"
    AFTER INSERT OR DELETE ON "rental_hold"
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION "rental_holds_complete"();

-- A rental booking's rental, period and count never change once made (ADR-0021 decision 11):
-- its holds are for that period. Staff cancel and book again.
CREATE FUNCTION "booking_rental_fixed"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW."rentalServiceId" IS DISTINCT FROM OLD."rentalServiceId"
        OR NEW."rentalStartsAt" IS DISTINCT FROM OLD."rentalStartsAt"
        OR NEW."rentalEndsAt" IS DISTINCT FROM OLD."rentalEndsAt"
        OR NEW."rentalUnitCount" IS DISTINCT FROM OLD."rentalUnitCount"
        OR NEW."rentalPeriodUnit" IS DISTINCT FROM OLD."rentalPeriodUnit"
        OR NEW."departureId" IS DISTINCT FROM OLD."departureId" THEN
        RAISE EXCEPTION 'booking_rental_fixed: a rental booking''s period and count do not change'
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "booking_rental_fixed"
    BEFORE UPDATE OF "rentalServiceId", "rentalStartsAt", "rentalEndsAt", "rentalUnitCount",
        "rentalPeriodUnit", "departureId" ON "booking"
    FOR EACH ROW WHEN (OLD."rentalServiceId" IS NOT NULL)
    EXECUTE FUNCTION "booking_rental_fixed"();

-- A unit with a hold not yet over cannot be removed (ADR-0021 decision 10). Holds are placed
-- with the unit read FOR SHARE, so a removal and a new hold wait for each other.
CREATE FUNCTION "rental_unit_removable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM "rental_hold" WHERE "unitId" = NEW."id" AND upper("period") > now()
    ) THEN
        RAISE EXCEPTION 'rental_unit_removable: unit % is held for a rental not yet over', NEW."id"
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "rental_unit_removable"
    BEFORE UPDATE OF "removedAt" ON "rental_unit"
    FOR EACH ROW WHEN (NEW."removedAt" IS NOT NULL AND OLD."removedAt" IS NULL)
    EXECUTE FUNCTION "rental_unit_removable"();

-- Units and rental bookings belong to a rental; departures never do. A service never becomes
-- a rental or stops being one: the kind is chosen when it is made (ADR-0021 decision 12).
CREATE FUNCTION "rental_kind_matches"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    svc uuid;
    want_rental boolean;
BEGIN
    IF TG_TABLE_NAME = 'booking' THEN
        svc := NEW."rentalServiceId"; want_rental := true;
    ELSIF TG_TABLE_NAME = 'rental_unit' THEN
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

CREATE TRIGGER "booking_rental_kind"
    BEFORE INSERT OR UPDATE OF "rentalServiceId" ON "booking"
    FOR EACH ROW WHEN (NEW."rentalServiceId" IS NOT NULL)
    EXECUTE FUNCTION "rental_kind_matches"();

CREATE TRIGGER "rental_unit_kind"
    BEFORE INSERT OR UPDATE OF "serviceId" ON "rental_unit"
    FOR EACH ROW EXECUTE FUNCTION "rental_kind_matches"();

CREATE TRIGGER "departure_kind"
    BEFORE INSERT OR UPDATE OF "serviceId" ON "departure"
    FOR EACH ROW EXECUTE FUNCTION "rental_kind_matches"();

CREATE FUNCTION "service_rental_kind_fixed"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'service_rental_kind_fixed: a service does not become a rental or stop being one'
        USING ERRCODE = 'check_violation';
END;
$$;

CREATE TRIGGER "service_rental_kind_fixed"
    BEFORE UPDATE OF "kind" ON "service"
    FOR EACH ROW WHEN ((OLD."kind" = 'RENTAL') <> (NEW."kind" = 'RENTAL'))
    EXECUTE FUNCTION "service_rental_kind_fixed"();
