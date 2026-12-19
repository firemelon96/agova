import { parseArgs } from 'node:util';
import { organizationIdSchema, SERVICES_PER_ORGANIZATION_MAX } from '@agova/validation';

export const ORG_SET_SERVICE_LIMIT_USAGE = [
  'Usage: org-set-service-limit --organization <organization id> --limit <number>',
  `  --limit  how many drafts and published services the business may have, 0 to ${SERVICES_PER_ORGANIZATION_MAX}`,
  '           (archived ones do not count; services above a lower limit stay)',
].join('\n');

export interface OrgSetServiceLimitArgs {
  organizationId: string;
  limit: number;
}

export class OrgSetServiceLimitArgsError extends Error {
  constructor(message: string) {
    super(`${message}\n${ORG_SET_SERVICE_LIMIT_USAGE}`);
    this.name = 'OrgSetServiceLimitArgsError';
  }
}

/** Parses the operator command that sets a business's service limit (owner decision 2026-12-19). */
export function parseOrgSetServiceLimitArgs(argv: string[]): OrgSetServiceLimitArgs {
  let values: { organization?: string; limit?: string };
  try {
    ({ values } = parseArgs({
      args: argv,
      options: { organization: { type: 'string' }, limit: { type: 'string' } },
      strict: true,
      allowPositionals: false,
    }));
  } catch (err) {
    throw new OrgSetServiceLimitArgsError(err instanceof Error ? err.message : 'Invalid arguments');
  }

  if (values.organization === undefined) {
    throw new OrgSetServiceLimitArgsError('--organization: Required.');
  }
  const id = organizationIdSchema.safeParse(values.organization.trim());
  if (!id.success) throw new OrgSetServiceLimitArgsError('--organization: Use an organization id.');

  if (values.limit === undefined) throw new OrgSetServiceLimitArgsError('--limit: Required.');
  const text = values.limit.trim();
  const limit = Number(text);
  if (!/^\d+$/.test(text) || limit > SERVICES_PER_ORGANIZATION_MAX) {
    throw new OrgSetServiceLimitArgsError(
      `--limit: Use a whole number from 0 to ${SERVICES_PER_ORGANIZATION_MAX}.`,
    );
  }
  return { organizationId: id.data, limit };
}
