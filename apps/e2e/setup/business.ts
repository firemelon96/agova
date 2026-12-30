import { randomInt, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { acceptInvitation } from './accounts';
import { run } from './processes';
import { API_DIST, apiEnv, E2E_DIR } from './settings';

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

/** A business whose owner has already set a password. */
export async function createBusiness(name: string): Promise<Business> {
  const business = await inviteBusiness(name);
  await acceptInvitation(business.owner.email, business.owner.password, visitorAddress());
  return business;
}

/** Puts a business on the "Website" plan, with the operator's own command. */
export async function giveWebsitePlan(organizationId: string): Promise<void> {
  await run({
    name: 'Setting the plan',
    command: process.execPath,
    args: [
      join(API_DIST, 'org-set-plan.js'),
      ...['--organization', organizationId],
      ...['--plan', 'website'],
    ],
    cwd: E2E_DIR,
    env: apiEnv,
  });
}
