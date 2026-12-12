import { parseArgs } from 'node:util';
import { organizationIdSchema, type OrganizationPlan } from '@agova/validation';

export const ORG_SET_PLAN_USAGE = [
  'Usage: org-set-plan --organization <organization id> --plan <booking-page | website>',
  '  booking-page  "Booking page and widget": the booking page and the widget; a published',
  '                website comes down at once (its draft is kept)',
  '  website       "Website": also a website from a preset, built by the owner and admins',
].join('\n');

const PLANS: Readonly<Record<string, OrganizationPlan>> = {
  'booking-page': 'BOOKING_PAGE',
  website: 'WEBSITE',
};

export interface OrgSetPlanArgs {
  organizationId: string;
  plan: OrganizationPlan;
}

export class OrgSetPlanArgsError extends Error {
  constructor(message: string) {
    super(`${message}\n${ORG_SET_PLAN_USAGE}`);
    this.name = 'OrgSetPlanArgsError';
  }
}

/** Parses the operator command that sets an organization's plan (ADR-0017). */
export function parseOrgSetPlanArgs(argv: string[]): OrgSetPlanArgs {
  let values: { organization?: string; plan?: string };
  try {
    ({ values } = parseArgs({
      args: argv,
      options: { organization: { type: 'string' }, plan: { type: 'string' } },
      strict: true,
      allowPositionals: false,
    }));
  } catch (err) {
    throw new OrgSetPlanArgsError(err instanceof Error ? err.message : 'Invalid arguments');
  }

  if (values.organization === undefined) throw new OrgSetPlanArgsError('--organization: Required.');
  const id = organizationIdSchema.safeParse(values.organization.trim());
  if (!id.success) throw new OrgSetPlanArgsError('--organization: Use an organization id.');

  if (values.plan === undefined) throw new OrgSetPlanArgsError('--plan: Required.');
  const plan = PLANS[values.plan.trim().toLowerCase()];
  if (!plan) throw new OrgSetPlanArgsError('--plan: Use booking-page or website.');
  return { organizationId: id.data, plan };
}
