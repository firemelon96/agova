-- Owner decision (2026-12-07, ADR-0004): every organization's public booking page address is
-- made from its name. Gives one to each organization that has none, oldest first, with the rules
-- of slugFromName and slugCandidate in packages/validation (src/organizations.ts):
-- accents removed, lowercase, other runs of characters a single hyphen, at most 40 characters;
-- "-business" added to a short or reserved one, "business" when nothing is left; then -2, -3 and
-- so on while taken. Addresses already set are kept. The reserved words are those of 2026-12-07.
DO $$
DECLARE
  org RECORD;
  base TEXT;
  candidate TEXT;
  n INT;
  reserved CONSTANT TEXT[] := ARRAY[
    'about', 'account', 'admin', 'agova', 'api', 'app', 'auth', 'b', 'billing', 'book',
    'booking', 'bookings', 'dashboard', 'design-system', 'docs', 'find', 'forgot-password',
    'help', 'login', 'new', 'o', 'privacy', 'reset-password', 'root', 'security', 'settings',
    'sign-in', 'sign-out', 'sign-up', 'status', 'support', 'system', 'terms', 'www'
  ];
BEGIN
  FOR org IN SELECT "id", "name" FROM "organization" WHERE "slug" IS NULL ORDER BY "createdAt", "id"
  LOOP
    base := lower(regexp_replace(normalize(org."name", NFKD), '[̀-ͯ]', '', 'g'));
    base := regexp_replace(base, '[^a-z0-9]+', '-', 'g');
    base := regexp_replace(base, '^-+|-+$', '', 'g');
    base := regexp_replace(left(base, 40), '-+$', '');
    IF base = '' THEN
      base := 'business';
    ELSIF char_length(base) < 3 OR base = ANY (reserved) THEN
      base := base || '-business';
    END IF;

    candidate := base;
    n := 1;
    WHILE EXISTS (SELECT 1 FROM "organization" WHERE "slug" = candidate) LOOP
      n := n + 1;
      candidate := regexp_replace(left(base, 40 - char_length('-' || n)), '-+$', '') || '-' || n;
    END LOOP;

    UPDATE "organization" SET "slug" = candidate WHERE "id" = org."id";
  END LOOP;
END
$$;
