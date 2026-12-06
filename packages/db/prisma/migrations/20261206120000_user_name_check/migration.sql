-- Names of people (ADR-0012): not blank, at most 100 characters, one line. Better Auth's user
-- hooks check the same rules first (packages/auth); this is the last line of defence.
-- Prisma does not model CHECK constraints, so it is added by hand.

-- Refuse with a clear message, instead of a constraint error, if existing names break the rule.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM "user"
        WHERE btrim("name") = '' OR char_length("name") > 100 OR "name" ~ '[[:cntrl:]]'
    ) THEN
        RAISE EXCEPTION 'Some user names are blank, longer than 100 characters, or contain line breaks. Fix them before applying this migration.';
    END IF;
END
$$;

ALTER TABLE "user" ADD CONSTRAINT "user_name_check"
    CHECK (btrim("name") <> '' AND char_length("name") <= 100 AND "name" !~ '[[:cntrl:]]');
