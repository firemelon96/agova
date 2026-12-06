import { parseArgs } from 'node:util';
import { organizationIdSchema, organizationSlugSchema } from '@agova/validation';

export const ORG_SET_SLUG_USAGE = [
  'Usage: org-set-slug --organization <organization id> (--slug <address> | --clear)',
  '  --slug    the public booking page becomes /b/<address>; any old address stops working',
  '  --clear   removes the public booking page',
].join('\n');

export interface OrgSetSlugArgs {
  organizationId: string;
  /** Null removes the public page. */
  slug: string | null;
}

export class OrgSetSlugArgsError extends Error {
  constructor(message: string) {
    super(`${message}\n${ORG_SET_SLUG_USAGE}`);
    this.name = 'OrgSetSlugArgsError';
  }
}

/** Parses the operator command that sets or clears an organization's public address. */
export function parseOrgSetSlugArgs(argv: string[]): OrgSetSlugArgs {
  let values: { organization?: string; slug?: string; clear?: boolean };
  try {
    ({ values } = parseArgs({
      args: argv,
      options: {
        organization: { type: 'string' },
        slug: { type: 'string' },
        clear: { type: 'boolean' },
      },
      strict: true,
      allowPositionals: false,
    }));
  } catch (err) {
    throw new OrgSetSlugArgsError(err instanceof Error ? err.message : 'Invalid arguments');
  }

  if (values.organization === undefined) throw new OrgSetSlugArgsError('--organization: Required.');
  const id = organizationIdSchema.safeParse(values.organization.trim());
  if (!id.success) throw new OrgSetSlugArgsError('--organization: Use an organization id.');

  if (values.clear && values.slug !== undefined) {
    throw new OrgSetSlugArgsError('Give either --slug or --clear, not both.');
  }
  if (values.clear) return { organizationId: id.data, slug: null };
  if (values.slug === undefined) throw new OrgSetSlugArgsError('--slug or --clear: Required.');
  const slug = organizationSlugSchema.safeParse(values.slug);
  if (!slug.success) {
    throw new OrgSetSlugArgsError(`--slug: ${slug.error.issues[0]?.message ?? 'Invalid.'}`);
  }
  return { organizationId: id.data, slug: slug.data };
}
