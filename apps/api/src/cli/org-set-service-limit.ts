// Operator command: sets how many drafts and published services a business may have (owner
// decision 2026-12-19, for the pilot). Every business starts with 5.
//
//   Local:      pnpm --filter @agova/api org:set-service-limit --organization <id> --limit 10
//   Container:  docker compose exec api node dist/org-set-service-limit.js --organization <id> --limit 10
import { createDbClient } from '@agova/db';
import { EnvError, parseEnv } from '../env';
import { setOrganizationServiceLimit } from '../organizations/service';
import {
  OrgSetServiceLimitArgsError,
  parseOrgSetServiceLimitArgs,
  type OrgSetServiceLimitArgs,
} from './org-set-service-limit-args';

async function main(): Promise<number> {
  let args: OrgSetServiceLimitArgs;
  let env;
  try {
    args = parseOrgSetServiceLimitArgs(process.argv.slice(2));
    env = parseEnv(process.env);
  } catch (err) {
    if (err instanceof OrgSetServiceLimitArgsError || err instanceof EnvError) {
      console.error(err.message);
      return 1;
    }
    throw err;
  }

  const db = createDbClient(env.DATABASE_URL);
  try {
    const result = await setOrganizationServiceLimit(db, args.organizationId, args.limit);
    if (!result) {
      console.error('No organization has this id.');
      return 1;
    }
    console.log(
      `"${result.name}" may now have ${result.serviceLimit} services (drafts and published); it has ${result.activeServices}.`,
    );
    return 0;
  } catch (err) {
    // Print only the error type: driver messages can include connection details.
    console.error(
      `Failed to set the service limit (${err instanceof Error ? err.name : 'unknown error'}).`,
    );
    return 1;
  } finally {
    await db.$disconnect();
  }
}

main().then(
  (code) => process.exit(code),
  () => {
    console.error('Failed to set the service limit.');
    process.exit(1);
  },
);
