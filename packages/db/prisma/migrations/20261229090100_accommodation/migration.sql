-- Accommodation (ADR-0022), part 2: room types booked by the night on the rentals' units and
-- holds, their season prices, and entire houses whose bookings hold their rooms' units. Rentals,
-- tours and transfers, and their bookings, are unchanged.

-- Wait at most 5 seconds for each lock, as 20261223090100_rentals does: on a timeout the
-- migration fails whole, and is run again when the API is quiet.
SET lock_timeout = '5s';

-- AlterTable
ALTER TABLE "service" ADD COLUMN     "adultsIncluded" INTEGER,
ADD COLUMN     "checkInMinute" INTEGER,
ADD COLUMN     "checkOutMinute" INTEGER,
ADD COLUMN     "extraAdultFee" INTEGER,
ADD COLUMN     "listingDetails" JSONB,
ADD COLUMN     "minNights" INTEGER,
ADD COLUMN     "nightlyPrice" INTEGER,
ADD COLUMN     "refundDays" INTEGER;

-- AlterTable
ALTER TABLE "booking" ADD COLUMN     "checkInMinute" INTEGER,
ADD COLUMN     "checkOutMinute" INTEGER,
ADD COLUMN     "refundDays" INTEGER;

-- A hold now says whose unit it is apart from whose booking it is, so a house's booking can hold
-- its rooms' units. Until now they were always the same service. Its triggers are off for this
-- one update: they would refuse the past holds of completed bookings, which do not change here.
ALTER TABLE "rental_hold" ADD COLUMN     "unitServiceId" UUID;
ALTER TABLE "rental_hold" DISABLE TRIGGER USER;
UPDATE "rental_hold" SET "unitServiceId" = "serviceId";
ALTER TABLE "rental_hold" ENABLE TRIGGER USER;
ALTER TABLE "rental_hold" ALTER COLUMN "unitServiceId" SET NOT NULL;

-- CreateTable
CREATE TABLE "service_season" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "serviceId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "firstNight" DATE NOT NULL,
    "lastNight" DATE NOT NULL,
    "nightlyPrice" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "service_season_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "house_room" (
    "roomServiceId" UUID NOT NULL,
    "houseServiceId" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "house_room_pkey" PRIMARY KEY ("roomServiceId")
);

-- CreateIndex
CREATE INDEX "service_season_organizationId_idx" ON "service_season"("organizationId");

-- CreateIndex
CREATE INDEX "service_season_serviceId_organizationId_idx" ON "service_season"("serviceId", "organizationId");

-- CreateIndex
CREATE INDEX "house_room_organizationId_idx" ON "house_room"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "house_room_roomServiceId_organizationId_key" ON "house_room"("roomServiceId", "organizationId");

-- CreateIndex
CREATE INDEX "house_room_houseServiceId_organizationId_idx" ON "house_room"("houseServiceId", "organizationId");

-- CreateIndex
CREATE INDEX "rental_hold_unitServiceId_idx" ON "rental_hold"("unitServiceId");

-- AddForeignKey
ALTER TABLE "service_season" ADD CONSTRAINT "service_season_serviceId_organizationId_fkey" FOREIGN KEY ("serviceId", "organizationId") REFERENCES "service"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "house_room" ADD CONSTRAINT "house_room_roomServiceId_organizationId_fkey" FOREIGN KEY ("roomServiceId", "organizationId") REFERENCES "service"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "house_room" ADD CONSTRAINT "house_room_houseServiceId_organizationId_fkey" FOREIGN KEY ("houseServiceId", "organizationId") REFERENCES "service"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;

-- DropForeignKey
ALTER TABLE "rental_hold" DROP CONSTRAINT "rental_hold_unitId_serviceId_organizationId_fkey";

-- AddForeignKey
ALTER TABLE "rental_hold" ADD CONSTRAINT "rental_hold_unitId_unitServiceId_organizationId_fkey" FOREIGN KEY ("unitId", "unitServiceId", "organizationId") REFERENCES "rental_unit"("id", "serviceId", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Prisma does not model CHECK or EXCLUDE constraints or triggers; added by hand. The API checks
-- the same rules first.

-- Accommodation has no route, as tours and rentals.
ALTER TABLE "service" DROP CONSTRAINT "service_route_check";
ALTER TABLE "service" ADD CONSTRAINT "service_route_check" CHECK (
    ("kind" IN ('TOUR', 'RENTAL', 'ACCOMMODATION') AND "routeFrom" IS NULL AND "routeTo" IS NULL)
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

-- Nor per-person or private prices: its own prices are in service_accommodation_check.
ALTER TABLE "service" DROP CONSTRAINT "service_modes_check";
ALTER TABLE "service" ADD CONSTRAINT "service_modes_check" CHECK (
    "kind" IN ('RENTAL', 'ACCOMMODATION')
    OR ("joinerEnabled" AND "adultPrice" IS NOT NULL)
    OR (NOT "joinerEnabled"
        AND ("privatePrice" IS NOT NULL OR jsonb_array_length("privateTiers") > 0)
        AND "adultPrice" IS NULL AND "childPrice" IS NULL AND "infantPrice" IS NULL)
);

-- As before, but accommodation shares two of a rental's columns: the guests each unit takes and
-- the place (service_accommodation_check has their rules).
ALTER TABLE "service" DROP CONSTRAINT "service_rental_check";
ALTER TABLE "service" ADD CONSTRAINT "service_rental_check" CHECK (
    ("kind" <> 'RENTAL'
        AND ("kind" = 'ACCOMMODATION' OR ("guestsPerUnit" IS NULL AND "rentalPlace" IS NULL))
        AND "hourlyPrice" IS NULL AND "dailyPrice" IS NULL
        AND "minHours" IS NULL AND "minDays" IS NULL
        AND "opensAtMinute" IS NULL AND "closesAtMinute" IS NULL
        AND "heldAtPickup" IS NULL)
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

-- Only accommodation has these settings (ADR-0022 decisions 3, 6, 7, 10, 13): 1-200 rooms
-- (defaultCapacity) of at most 1-20 guests, with 1 or more adults in the price and a fee for each
-- one more; a normal nightly price; a shortest stay of 1-30 nights; check-out no later than
-- check-in, on the half hour; a place; with a deposit, the days before check-in it is returned in
-- full; and nothing of a tour. Its durationMinutes is one night. Every column is tested IS NOT
-- NULL first: a check whose result is NULL passes.
ALTER TABLE "service" ADD CONSTRAINT "service_accommodation_check" CHECK (
    ("kind" <> 'ACCOMMODATION'
        AND "nightlyPrice" IS NULL AND "adultsIncluded" IS NULL AND "extraAdultFee" IS NULL
        AND "minNights" IS NULL AND "checkInMinute" IS NULL AND "checkOutMinute" IS NULL
        AND "refundDays" IS NULL AND "listingDetails" IS NULL)
    OR ("kind" = 'ACCOMMODATION'
        AND "defaultCapacity" BETWEEN 1 AND 200
        AND "guestsPerUnit" IS NOT NULL AND "guestsPerUnit" BETWEEN 1 AND 20
        AND "adultsIncluded" IS NOT NULL AND "adultsIncluded" BETWEEN 1 AND "guestsPerUnit"
        AND "extraAdultFee" IS NOT NULL AND "extraAdultFee" BETWEEN 0 AND 100000000
        AND "nightlyPrice" IS NOT NULL AND "nightlyPrice" BETWEEN 0 AND 100000000
        AND "minNights" IS NOT NULL AND "minNights" BETWEEN 1 AND 30
        AND "checkInMinute" IS NOT NULL AND "checkInMinute" BETWEEN 0 AND 1410
        AND "checkInMinute" % 30 = 0
        AND "checkOutMinute" IS NOT NULL AND "checkOutMinute" BETWEEN 0 AND "checkInMinute"
        AND "checkOutMinute" % 30 = 0
        AND ("refundDays" IS NULL OR "refundDays" BETWEEN 0 AND 365)
        AND ("depositPercent" IS NULL OR "refundDays" IS NOT NULL)
        AND "listingDetails" IS NOT NULL AND jsonb_typeof("listingDetails") = 'object'
        AND "rentalPlace" IS NOT NULL AND btrim("rentalPlace") <> ''
        AND char_length("rentalPlace") <= 200 AND "rentalPlace" !~ '[[:cntrl:]]'
        AND "durationMinutes" = 1440
        AND "tourType" = 'DAY'
        AND "adultPrice" IS NULL AND "childPrice" IS NULL AND "infantPrice" IS NULL
        AND "privatePrice" IS NULL AND jsonb_array_length("privateTiers") = 0
        AND jsonb_array_length("departurePeriods") = 0
        AND jsonb_array_length("itinerary") = 0
        AND jsonb_array_length("inclusions") = 0)
);

-- A stay is a booking by the night. Only a stay keeps check-in and check-out times and refund
-- terms; infants are not counted (decision 7); with a deposit it has its refund terms.
ALTER TABLE "booking" ADD CONSTRAINT "booking_stay_check" CHECK (
    ("rentalPeriodUnit" IS DISTINCT FROM 'NIGHT'
        AND "checkInMinute" IS NULL AND "checkOutMinute" IS NULL AND "refundDays" IS NULL)
    OR ("rentalPeriodUnit" IS NOT DISTINCT FROM 'NIGHT'
        AND "checkInMinute" IS NOT NULL AND "checkInMinute" BETWEEN 0 AND 1410
        AND "checkOutMinute" IS NOT NULL AND "checkOutMinute" BETWEEN 0 AND "checkInMinute"
        AND ("refundDays" IS NULL OR "refundDays" BETWEEN 0 AND 365)
        AND ("depositAmount" IS NULL OR "refundDays" IS NOT NULL)
        AND "infants" = 0)
);

-- A season's first and last night, both charged at its price: at most 366 nights.
ALTER TABLE "service_season" ADD CONSTRAINT "service_season_check" CHECK (
    btrim("name") <> '' AND char_length("name") <= 60 AND "name" !~ '[[:cntrl:]]'
    AND isfinite("firstNight") AND isfinite("lastNight")
    AND "lastNight" >= "firstNight" AND "lastNight" - "firstNight" < 366
    AND "nightlyPrice" BETWEEN 0 AND 100000000
);

-- Where seasons overlap the one with fewer nights sets the price, so two of equal length never
-- overlap (decision 6).
ALTER TABLE "service_season" ADD CONSTRAINT "service_season_no_equal_overlap"
    EXCLUDE USING gist ("serviceId" WITH =, ("lastNight" - "firstNight") WITH =,
        daterange("firstNight", "lastNight", '[]') WITH &&);

-- Units out of use are the listing's own.
ALTER TABLE "rental_hold" ADD CONSTRAINT "rental_hold_outage_unit_check"
    CHECK ("outageId" IS NULL OR "unitServiceId" = "serviceId");

-- As before, and: a hold that names no unit service is on its own service's unit; and a booking
-- holds its own service's units, or, for a house rented by the room too, its rooms' units and
-- never one of its own.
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
    IF NEW."unitServiceId" IS NULL THEN
        NEW."unitServiceId" := NEW."serviceId";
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
        IF NEW."unitServiceId" = NEW."serviceId" THEN
            IF EXISTS (SELECT 1 FROM "house_room" WHERE "houseServiceId" = NEW."serviceId") THEN
                RAISE EXCEPTION 'rental_hold: house % is booked by its rooms'' units',
                    NEW."serviceId" USING ERRCODE = 'check_violation';
            END IF;
        ELSIF NOT EXISTS (
            SELECT 1 FROM "house_room"
            WHERE "roomServiceId" = NEW."unitServiceId" AND "houseServiceId" = NEW."serviceId"
        ) THEN
            RAISE EXCEPTION 'rental_hold: service % is not a room of %',
                NEW."unitServiceId", NEW."serviceId" USING ERRCODE = 'check_violation';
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

-- As before, and a house's booking not yet over holds every unit of every room in it, not only as
-- many as it says (decision 14).
CREATE OR REPLACE FUNCTION "rental_holds_complete"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    b_id uuid;
    b_status "booking_status";
    b_count int;
    b_service uuid;
    b_ends timestamptz;
    held int;
BEGIN
    IF TG_TABLE_NAME = 'rental_hold' THEN
        b_id := CASE WHEN TG_OP = 'DELETE' THEN OLD."bookingId" ELSE NEW."bookingId" END;
    ELSE
        b_id := NEW."id";
    END IF;
    SELECT "status", "rentalUnitCount", "rentalServiceId", "rentalEndsAt"
        INTO b_status, b_count, b_service, b_ends
        FROM "booking" WHERE "id" = b_id AND "rentalServiceId" IS NOT NULL;
    IF b_status IN ('PENDING', 'CONFIRMED') THEN
        SELECT count(*) INTO held FROM "rental_hold" WHERE "bookingId" = b_id;
        IF held <> b_count THEN
            RAISE EXCEPTION 'rental_holds_complete: booking % holds % of its % units',
                b_id, held, b_count USING ERRCODE = 'check_violation';
        END IF;
        -- The house is locked, so a room being added is waited for and seen, whoever books it.
        IF b_ends > now()
            AND EXISTS (SELECT 1 FROM "house_room" WHERE "houseServiceId" = b_service) THEN
            PERFORM 1 FROM "service" WHERE "id" = b_service FOR NO KEY UPDATE;
        END IF;
        IF b_ends > now() AND EXISTS (
            SELECT 1 FROM "house_room" r
            JOIN "rental_unit" u ON u."serviceId" = r."roomServiceId" AND u."removedAt" IS NULL
            WHERE r."houseServiceId" = b_service
              AND NOT EXISTS (
                SELECT 1 FROM "rental_hold" h WHERE h."bookingId" = b_id AND h."unitId" = u."id")
        ) THEN
            RAISE EXCEPTION 'rental_holds_complete: booking % does not hold every room of the house',
                b_id USING ERRCODE = 'check_violation';
        END IF;
    END IF;
    RETURN NULL;
END;
$$;

-- As before, and a stay's check-in and check-out times and refund terms are kept as booked.
CREATE OR REPLACE FUNCTION "booking_rental_fixed"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW."rentalServiceId" IS DISTINCT FROM OLD."rentalServiceId"
        OR NEW."rentalStartsAt" IS DISTINCT FROM OLD."rentalStartsAt"
        OR NEW."rentalEndsAt" IS DISTINCT FROM OLD."rentalEndsAt"
        OR NEW."rentalUnitCount" IS DISTINCT FROM OLD."rentalUnitCount"
        OR NEW."rentalPeriodUnit" IS DISTINCT FROM OLD."rentalPeriodUnit"
        OR NEW."checkInMinute" IS DISTINCT FROM OLD."checkInMinute"
        OR NEW."checkOutMinute" IS DISTINCT FROM OLD."checkOutMinute"
        OR NEW."refundDays" IS DISTINCT FROM OLD."refundDays"
        OR NEW."departureId" IS DISTINCT FROM OLD."departureId" THEN
        RAISE EXCEPTION 'booking_rental_fixed: a rental booking''s period and count do not change'
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER "booking_rental_fixed" ON "booking";
CREATE TRIGGER "booking_rental_fixed"
    BEFORE UPDATE OF "rentalServiceId", "rentalStartsAt", "rentalEndsAt", "rentalUnitCount",
        "rentalPeriodUnit", "checkInMinute", "checkOutMinute", "refundDays", "departureId"
    ON "booking"
    FOR EACH ROW WHEN (OLD."rentalServiceId" IS NOT NULL)
    EXECUTE FUNCTION "booking_rental_fixed"();

-- Units, outages and bookings over a period belong to a rental or accommodation; departures never
-- do. Accommodation is booked by the night, and only it is.
CREATE OR REPLACE FUNCTION "rental_kind_matches"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    svc uuid;
    svc_kind "service_kind";
    want_units boolean;
BEGIN
    IF TG_TABLE_NAME = 'booking' THEN
        svc := NEW."rentalServiceId"; want_units := true;
    ELSIF TG_TABLE_NAME IN ('rental_unit', 'rental_outage') THEN
        svc := NEW."serviceId"; want_units := true;
    ELSE
        svc := NEW."serviceId"; want_units := false;
    END IF;
    SELECT "kind" INTO svc_kind FROM "service" WHERE "id" = svc;
    IF svc_kind IS NOT NULL AND (svc_kind IN ('RENTAL', 'ACCOMMODATION')) <> want_units THEN
        RAISE EXCEPTION 'rental_kind_matches: service % is the wrong kind for %', svc, TG_TABLE_NAME
            USING ERRCODE = 'check_violation';
    END IF;
    IF TG_TABLE_NAME = 'booking' THEN
        IF svc_kind IS NOT NULL
            AND (svc_kind = 'ACCOMMODATION') <> (NEW."rentalPeriodUnit" IS NOT DISTINCT FROM 'NIGHT')
        THEN
            RAISE EXCEPTION 'rental_kind_matches: only accommodation is booked by the night'
                USING ERRCODE = 'check_violation';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

-- A service never becomes a rental or accommodation, or stops being one.
DROP TRIGGER "service_rental_kind_fixed" ON "service";
CREATE TRIGGER "service_rental_kind_fixed"
    BEFORE UPDATE OF "kind" ON "service"
    FOR EACH ROW WHEN (OLD."kind" IS DISTINCT FROM NEW."kind"
        AND (OLD."kind" IN ('RENTAL', 'ACCOMMODATION') OR NEW."kind" IN ('RENTAL', 'ACCOMMODATION')))
    EXECUTE FUNCTION "service_rental_kind_fixed"();

-- Season prices belong to accommodation.
CREATE FUNCTION "service_season_kind"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM "service" WHERE "id" = NEW."serviceId" AND "kind" <> 'ACCOMMODATION')
    THEN
        RAISE EXCEPTION 'service_season_kind: service % is not accommodation', NEW."serviceId"
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "service_season_kind"
    BEFORE INSERT OR UPDATE OF "serviceId" ON "service_season"
    FOR EACH ROW EXECUTE FUNCTION "service_season_kind"();

-- Whether a house has a booking not yet over. Its row is locked first, as the API does to book it,
-- so a booking being made and a change to its rooms wait for each other.
CREATE FUNCTION "house_has_bookings"("house" uuid) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
    PERFORM 1 FROM "service" WHERE "id" = "house" FOR NO KEY UPDATE;
    RETURN EXISTS (
        SELECT 1 FROM "booking"
        WHERE "rentalServiceId" = "house" AND "status" IN ('PENDING', 'CONFIRMED')
          AND "rentalEndsAt" > now()
    );
END;
$$;

-- A house and its rooms are accommodation of one business, one level deep, and which rooms a house
-- has does not change while it has a booking not yet over: that booking holds the rooms it had
-- (decision 14). The house is locked before its room.
CREATE FUNCTION "house_room_allowed"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'UPDATE' THEN
        RAISE EXCEPTION 'house_room_allowed: a room is added or taken out, not changed'
            USING ERRCODE = 'check_violation';
    END IF;
    IF "house_has_bookings"(CASE WHEN TG_OP = 'DELETE' THEN OLD."houseServiceId"
                                 ELSE NEW."houseServiceId" END) THEN
        RAISE EXCEPTION 'house_room_allowed: the house has a booking not yet over'
            USING ERRCODE = 'check_violation';
    END IF;
    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    PERFORM 1 FROM "service" WHERE "id" = NEW."roomServiceId" FOR NO KEY UPDATE;
    IF NEW."houseServiceId" = NEW."roomServiceId"
        OR EXISTS (SELECT 1 FROM "service"
            WHERE "id" IN (NEW."houseServiceId", NEW."roomServiceId") AND "kind" <> 'ACCOMMODATION')
        OR EXISTS (SELECT 1 FROM "house_room" WHERE "roomServiceId" = NEW."houseServiceId")
        OR EXISTS (SELECT 1 FROM "house_room" WHERE "houseServiceId" = NEW."roomServiceId") THEN
        RAISE EXCEPTION 'house_room_allowed: % cannot be a room of %',
            NEW."roomServiceId", NEW."houseServiceId" USING ERRCODE = 'check_violation';
    END IF;
    IF EXISTS (SELECT 1 FROM "rental_unit"
        WHERE "serviceId" = NEW."houseServiceId" AND "removedAt" IS NULL) THEN
        RAISE EXCEPTION 'house_room_allowed: house % still has a unit of its own',
            NEW."houseServiceId" USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "house_room_allowed"
    BEFORE INSERT OR UPDATE OR DELETE ON "house_room"
    FOR EACH ROW EXECUTE FUNCTION "house_room_allowed"();

-- Nor does a room type of that house get another room, new or brought back: the booking would not
-- hold it. A house has no unit of its own (decision 14). The house is locked before its room, the
-- order every path takes, then read again: it may have changed while waiting.
CREATE FUNCTION "rental_unit_house_free"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    house uuid;
    house_now uuid;
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM "service" WHERE "id" = NEW."serviceId" AND "kind" = 'ACCOMMODATION'
    ) THEN
        RETURN NEW;
    END IF;
    SELECT "houseServiceId" INTO house FROM "house_room" WHERE "roomServiceId" = NEW."serviceId";
    IF house IS NOT NULL AND "house_has_bookings"(house) THEN
        RAISE EXCEPTION 'rental_unit_house_free: the house has a booking not yet over'
            USING ERRCODE = 'check_violation';
    END IF;
    PERFORM 1 FROM "service" WHERE "id" = NEW."serviceId" FOR NO KEY UPDATE;
    SELECT "houseServiceId" INTO house_now FROM "house_room"
        WHERE "roomServiceId" = NEW."serviceId";
    IF house_now IS DISTINCT FROM house THEN
        RAISE EXCEPTION 'rental_unit_house_free: the house of service % just changed',
            NEW."serviceId" USING ERRCODE = 'check_violation';
    END IF;
    IF EXISTS (SELECT 1 FROM "house_room" WHERE "houseServiceId" = NEW."serviceId") THEN
        RAISE EXCEPTION 'rental_unit_house_free: house % has rooms, not a unit of its own',
            NEW."serviceId" USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "rental_unit_house_free_insert"
    BEFORE INSERT ON "rental_unit"
    FOR EACH ROW WHEN (NEW."removedAt" IS NULL)
    EXECUTE FUNCTION "rental_unit_house_free"();

CREATE TRIGGER "rental_unit_house_free_update"
    BEFORE UPDATE OF "removedAt" ON "rental_unit"
    FOR EACH ROW WHEN (NEW."removedAt" IS NULL AND OLD."removedAt" IS NOT NULL)
    EXECUTE FUNCTION "rental_unit_house_free"();

-- A unit stays with its service, so the rules above cannot be passed by moving one.
CREATE FUNCTION "rental_unit_service_fixed"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'rental_unit_service_fixed: a unit does not move to another service'
        USING ERRCODE = 'check_violation';
END;
$$;

CREATE TRIGGER "rental_unit_service_fixed"
    BEFORE UPDATE OF "serviceId" ON "rental_unit"
    FOR EACH ROW WHEN (NEW."serviceId" IS DISTINCT FROM OLD."serviceId")
    EXECUTE FUNCTION "rental_unit_service_fixed"();
