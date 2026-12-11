-- ADR-0014 decision 5: a departure closed by a private package is worked out from the private
-- departures of the same tour during its days, not stored. One stored "closed by" could not
-- record a departure between two private packages. The column was never written.
ALTER TABLE "departure" DROP CONSTRAINT "departure_block_check";
ALTER TABLE "departure" DROP CONSTRAINT "departure_blockedById_fkey";
DROP INDEX "departure_blockedById_idx";
ALTER TABLE "departure" DROP COLUMN "blockedById";
