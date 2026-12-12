// Operator command: sets an organization's plan (ADR-0017), "Booking page and widget" or
// "Website". Plans are switched by the Kumpas team; nothing is billed (PD-008).
//
//   Local:      pnpm --filter @agova/api org:set-plan --organization <id> --plan website
//   Container:  docker compose exec api node dist/org-set-plan.js --organization <id> --plan ...
import { createDbClient } from '@agova/db';
import { EnvError, parseEnv } from '../env';
import { setOrganizationPlan } from '../organizations/service';
import { OrgSetPlanArgsError, parseOrgSetPlanArgs, type OrgSetPlanArgs } from './org-set-plan-args';

const PLAN_NAMES = { BOOKING_PAGE: 'Booking page and widget', WEBSITE: 'Website' } as const;

async function main(): Promise<number> {
  let args: OrgSetPlanArgs;
  let env;
  try {
    args = parseOrgSetPlanArgs(process.argv.slice(2));
    env = parseEnv(process.env);
  } catch (err) {
    if (err instanceof OrgSetPlanArgsError || err instanceof EnvError) {
      console.error(err.message);
      return 1;
    }
    throw err;
  }

  const db = createDbClient(env.DATABASE_URL);
  try {
    const organization = await setOrganizationPlan(db, args.organizationId, args.plan);
    if (!organization) {
      console.error('No organization has this id.');
      return 1;
    }
    console.log(`"${organization.name}" is now on the ${PLAN_NAMES[organization.plan]} plan.`);
    return 0;
  } catch (err) {
    // Print only the error type: driver messages can include connection details.
    console.error(`Failed to set the plan (${err instanceof Error ? err.name : 'unknown error'}).`);
    return 1;
  } finally {
    await db.$disconnect();
  }
}

main().then(
  (code) => process.exit(code),
  () => {
    console.error('Failed to set the plan.');
    process.exit(1);
  },
);
