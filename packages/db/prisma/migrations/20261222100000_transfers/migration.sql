-- Transfers (ADR-0020): a service kind on the tour engine with one route, and a pick-up place
-- (and optional drop-off) on each transfer booking. Existing services stay tours.

-- AlterEnum
ALTER TYPE "service_kind" ADD VALUE 'TRANSFER';

-- AlterTable
ALTER TABLE "service" ADD COLUMN "routeFrom" TEXT,
ADD COLUMN "routeTo" TEXT;

ALTER TABLE "booking" ADD COLUMN "pickupPlace" TEXT,
ADD COLUMN "dropoffPlace" TEXT;

-- Prisma does not model CHECK constraints; added by hand. The API checks the same rules first.
-- They test "kind" <> 'TOUR' rather than naming the new value, which PostgreSQL does not allow
-- in the transaction that adds it.

-- A tour has no route. A transfer has both ends of its route (one line, up to 100 characters),
-- is never a package, and has no departure periods, itinerary or inclusions: staff schedule its
-- trips (ADR-0020 decisions 1 and 3).
ALTER TABLE "service" ADD CONSTRAINT "service_route_check" CHECK (
    ("kind" = 'TOUR' AND "routeFrom" IS NULL AND "routeTo" IS NULL)
    OR ("kind" <> 'TOUR'
        AND btrim("routeFrom") <> '' AND char_length("routeFrom") <= 100
        AND "routeFrom" !~ '[[:cntrl:]]'
        AND btrim("routeTo") <> '' AND char_length("routeTo") <= 100
        AND "routeTo" !~ '[[:cntrl:]]'
        AND "tourType" = 'DAY'
        AND jsonb_array_length("departurePeriods") = 0
        AND jsonb_array_length("itinerary") = 0
        AND jsonb_array_length("inclusions") = 0)
);

-- Pick-up and drop-off: one line, up to 200 characters, not blank (ADR-0020 decision 6).
ALTER TABLE "booking" ADD CONSTRAINT "booking_places_check" CHECK (
    ("pickupPlace" IS NULL
        OR (btrim("pickupPlace") <> '' AND char_length("pickupPlace") <= 200
            AND "pickupPlace" !~ '[[:cntrl:]]'))
    AND ("dropoffPlace" IS NULL
        OR (btrim("dropoffPlace") <> '' AND char_length("dropoffPlace") <= 200
            AND "dropoffPlace" !~ '[[:cntrl:]]'))
);
