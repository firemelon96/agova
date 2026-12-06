// Operator command: sets or clears an organization's public booking page address (ADR-0004
// slice 2). Without one, the organization has no public page.
//
//   Local:      pnpm --filter @agova/api org:set-slug --organization <id> --slug island-tours
//               pnpm --filter @agova/api org:set-slug --organization <id> --clear
//   Container:  docker compose exec api node dist/org-set-slug.js --organization <id> --slug ...
import { createDbClient } from '@agova/db';
import { EnvError, parseEnv } from '../env';
import { setOrganizationSlug, SlugTakenError } from '../organizations/service';
import { OrgSetSlugArgsError, parseOrgSetSlugArgs, type OrgSetSlugArgs } from './org-set-slug-args';

async function main(): Promise<number> {
  let args: OrgSetSlugArgs;
  let env;
  try {
    args = parseOrgSetSlugArgs(process.argv.slice(2));
    env = parseEnv(process.env);
  } catch (err) {
    if (err instanceof OrgSetSlugArgsError || err instanceof EnvError) {
      console.error(err.message);
      return 1;
    }
    throw err;
  }

  const db = createDbClient(env.DATABASE_URL);
  try {
    const organization = await setOrganizationSlug(db, args.organizationId, args.slug);
    if (!organization) {
      console.error('No organization has this id.');
      return 1;
    }
    console.log(
      organization.slug
        ? `"${organization.name}" now has its public booking page at /b/${organization.slug}.`
        : `"${organization.name}" no longer has a public booking page.`,
    );
    return 0;
  } catch (err) {
    if (err instanceof SlugTakenError) {
      console.error(err.message);
      return 1;
    }
    // Print only the error type: driver messages can include connection details.
    console.error(
      `Failed to set the address (${err instanceof Error ? err.name : 'unknown error'}).`,
    );
    return 1;
  } finally {
    await db.$disconnect();
  }
}

main().then(
  (code) => process.exit(code),
  () => {
    console.error('Failed to set the address.');
    process.exit(1);
  },
);
