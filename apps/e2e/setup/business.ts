import { randomInt, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { acceptInvitation } from './accounts';
import { run } from './processes';
import { API_DIST, apiEnv, E2E_DIR, OWN_DOMAINS } from './settings';

export interface Business {
  name: string;
  /** Its public booking page is /b/<slug>. */
  slug: string;
  owner: { name: string; email: string; password: string };
}

/** An address of its own for one visitor. 10.0.0.0/8 is private, so never a real visitor's. */
export function visitorAddress(): string {
  const part = () => randomInt(1, 255);
  return `10.${part()}.${part()}.${part()}`;
}

/** Makes a business with the operator's own command. Its owner is emailed an invitation. */
export async function inviteBusiness(name: string): Promise<Business> {
  const id = randomUUID().slice(0, 8);
  const business: Business = {
    name,
    slug: `e2e-${id}`,
    owner: {
      name: 'Lorna Reyes',
      email: `owner-${id}@example.test`,
      password: 'a made-up browser test password',
    },
  };
  await run({
    name: 'Creating the business',
    command: process.execPath,
    args: [
      join(API_DIST, 'org-create.js'),
      ...['--name', name],
      ...['--slug', business.slug],
      ...['--owner-email', business.owner.email],
      ...['--owner-name', business.owner.name],
    ],
    cwd: E2E_DIR,
    env: apiEnv,
  });
  return business;
}

/** Moves a business to a plan with the operator's own command. */
export async function setPlan(organizationId: string, plan: 'website' | 'booking-page') {
  await run({
    name: 'Setting the plan',
    command: process.execPath,
    args: [join(API_DIST, 'org-set-plan.js'), '--organization', organizationId, '--plan', plan],
    cwd: E2E_DIR,
    env: apiEnv,
  });
}

/** A business whose owner has already set a password. */
export async function createBusiness(name: string): Promise<Business> {
  const business = await inviteBusiness(name);
  await acceptInvitation(business.owner.email, business.owner.password, visitorAddress());
  return business;
}

/**
 * Gives a business a live domain with a www address, and returns its name. Written to the tests'
 * database: going live for real takes DNS records and a certificate.
 */
export async function giveLiveDomain(organizationId: string, useWww = false): Promise<string> {
  const hostname = `tours-${randomUUID().slice(0, 8)}.${OWN_DOMAINS}`;
  if (!/^[0-9a-f-]{36}$/.test(organizationId)) throw new Error('Not an organization ID');
  const sql = `INSERT INTO organization_domain
    ("id", "organizationId", "hostname", "withWww", "useWww", "token", "status", "claimed",
     "liveAt", "updatedAt")
    VALUES ('${randomUUID()}', '${organizationId}', '${hostname}', true, ${useWww}, 'made-up',
      'LIVE', true, now(), now())`;
  await run({
    name: 'Making the domain live',
    command: 'docker',
    args: [
      ...['compose', '--file', join(E2E_DIR, 'compose.yaml'), 'exec', '-T', 'db'],
      ...['psql', '-U', 'e2e', '-d', 'agova_e2e', '-v', 'ON_ERROR_STOP=1', '-c', sql],
    ],
    cwd: E2E_DIR,
    env: apiEnv,
  });
  return hostname;
}
