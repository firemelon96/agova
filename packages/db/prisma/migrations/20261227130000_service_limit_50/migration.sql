-- Every business starts with 50 services instead of 5 (owner decision 2026-12-27). Businesses
-- still on 5 move to 50; a limit the operator set to another number stays. The operator command
-- org:set-service-limit and the database check (0 to 200) are unchanged.
ALTER TABLE "organization" ALTER COLUMN "serviceLimit" SET DEFAULT 50;

UPDATE "organization" SET "serviceLimit" = 50 WHERE "serviceLimit" = 5;
