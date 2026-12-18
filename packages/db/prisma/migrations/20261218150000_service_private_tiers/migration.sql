-- Private rates by group size (ADR-0014, owner decision 2026-12-18): a list of
-- { "upTo": guests, "amount": minor units } for the whole group, the API keeps it in order.
-- A tour has one private price, or rates by group size, or neither.
ALTER TABLE "service" ADD COLUMN "privateTiers" JSONB NOT NULL DEFAULT '[]';

ALTER TABLE "service" ADD CONSTRAINT "service_private_tiers_check" CHECK (
    jsonb_typeof("privateTiers") = 'array'
    AND ("privatePrice" IS NULL OR jsonb_array_length("privateTiers") = 0)
);

-- A private-only tour has a private price or rates by group size, and no per-person prices.
ALTER TABLE "service" DROP CONSTRAINT "service_modes_check";
ALTER TABLE "service" ADD CONSTRAINT "service_modes_check" CHECK (
    ("joinerEnabled" AND "adultPrice" IS NOT NULL)
    OR (NOT "joinerEnabled"
        AND ("privatePrice" IS NOT NULL OR jsonb_array_length("privateTiers") > 0)
        AND "adultPrice" IS NULL AND "childPrice" IS NULL AND "infantPrice" IS NULL)
);
