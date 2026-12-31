// Operator command: businesses' own domains (ADR-0017 decision 8). deploy/domain.sh runs it on the
// server around nginx and certbot.
//
//   Local:      pnpm --filter @agova/api domain list
//   Container:  docker compose exec api node dist/domain.js list
import { createDbClient, type PrismaClient } from '@agova/db';
import { createDomainLookup } from '../domains/dns';
import { checkDomain, goLive } from '../domains/service';
import { EnvError, parseEnv, type Env } from '../env';
import { DomainError } from '../http';
import { DomainArgsError, parseDomainArgs, type DomainArgs } from './domain-args';

async function list(db: PrismaClient): Promise<number> {
  const rows = await db.organizationDomain.findMany({
    include: { organization: { select: { name: true, plan: true } } },
    orderBy: [{ status: 'asc' }, { hostname: 'asc' }],
  });
  if (rows.length === 0) console.log('No business has added a domain.');
  for (const { hostname, status, lastCheckedAt, organization } of rows) {
    const checked = lastCheckedAt ? `checked ${lastCheckedAt.toISOString()}` : 'not checked yet';
    const plan = organization.plan === 'WEBSITE' ? '' : ', off the Website plan';
    console.log(`${status.padEnd(8)}  ${hostname}  "${organization.name}"  ${checked}${plan}`);
  }
  return 0;
}

/** Prints the names a certificate needs, one per line, and nothing else to stdout. */
async function check(db: PrismaClient, env: Env, hostname: string): Promise<number> {
  if (env.DOMAIN_TARGET_IP === undefined) {
    console.error('DOMAIN_TARGET_IP is not set: domains are off on this server.');
    return 1;
  }
  const deps = {
    db,
    lookup: createDomainLookup(),
    webOrigin: env.BETTER_AUTH_URL,
    // The team is running this command: no need to email them about it.
    teamEmail: null,
  };
  const rows = await db.organizationDomain.findMany({
    where: { hostname, organization: { plan: 'WEBSITE' } },
    orderBy: { claimed: 'desc' },
  });
  if (rows.length === 0) {
    console.error(`No business on the Website plan has added ${hostname}.`);
    return 1;
  }
  for (const row of rows) {
    try {
      await checkDomain(deps, env.DOMAIN_TARGET_IP, row);
    } catch (err) {
      // Another business holds it, which the loop has checked first.
      if (!(err instanceof DomainError)) throw err;
    }
  }
  const ready = await db.organizationDomain.findFirst({ where: { hostname, claimed: true } });
  if (!ready) {
    console.error(`${hostname} is not ready: its records are not all right yet.`);
    return 1;
  }
  console.log([hostname, ...(ready.withWww ? [`www.${hostname}`] : [])].join('\n'));
  return 0;
}

async function live(db: PrismaClient, env: Env, hostname: string): Promise<number> {
  const result = await goLive({ db, webOrigin: env.BETTER_AUTH_URL }, hostname);
  if (!result) {
    console.error(`No business has verified ${hostname}: run "check" first.`);
    return 1;
  }
  console.log(
    result.changed ? `${hostname} is live. Its owner is emailed.` : `${hostname} was already live.`,
  );
  return 0;
}

async function unused(db: PrismaClient, hostname: string): Promise<number> {
  // One switched off comes back by itself, so it still needs its certificate.
  const row = await db.organizationDomain.findFirst({
    where: { hostname, status: { not: 'PENDING' } },
    select: { status: true },
  });
  if (!row) return 0;
  console.error(`A business still uses ${hostname} (${row.status}). Its owner removes it first.`);
  return 1;
}

async function main(): Promise<number> {
  let args: DomainArgs;
  let env: Env;
  try {
    args = parseDomainArgs(process.argv.slice(2));
    env = parseEnv(process.env);
  } catch (err) {
    if (err instanceof DomainArgsError || err instanceof EnvError) {
      console.error(err.message);
      return 1;
    }
    throw err;
  }
  const db = createDbClient(env.DATABASE_URL);
  try {
    switch (args.action) {
      case 'list':
        return await list(db);
      case 'check':
        return await check(db, env, args.hostname);
      case 'live':
        return await live(db, env, args.hostname);
      case 'unused':
        return await unused(db, args.hostname);
    }
  } catch (err) {
    // Print only the error type: driver messages can include connection details.
    console.error(`Failed (${err instanceof Error ? err.name : 'unknown error'}).`);
    return 1;
  } finally {
    await db.$disconnect();
  }
}

main().then(
  (code) => process.exit(code),
  () => {
    console.error('Failed.');
    process.exit(1);
  },
);
