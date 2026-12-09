import { parseArgs } from 'node:util';
import {
  currencySchema,
  DEFAULT_ORGANIZATION_CURRENCY,
  DEFAULT_ORGANIZATION_TIMEZONE,
  organizationNameSchema,
  organizationSlugSchema,
  personNameSchema,
  timezoneSchema,
} from '@agova/validation';
import { z } from 'zod';

export const ORG_CREATE_USAGE = [
  'Usage: org-create --name <organization name> --owner-email <email>',
  '                  [--owner-name <name>] [--timezone <IANA timezone>] [--currency <code>]',
  '                  [--slug <public page address>]',
  '  --owner-name   required when the owner has no Kumpas account yet; they are invited by email',
  `  --timezone     defaults to ${DEFAULT_ORGANIZATION_TIMEZONE}`,
  `  --currency     ISO 4217 code for all prices; defaults to ${DEFAULT_ORGANIZATION_CURRENCY}`,
  '  --slug         the public booking page is /b/<slug>; defaults to one made from the name',
].join('\n');

export interface OrgCreateArgs {
  name: string;
  ownerEmail: string;
  ownerName?: string;
  timezone: string;
  currency: string;
  slug?: string;
}

export class OrgCreateArgsError extends Error {
  constructor(message: string) {
    super(`${message}\n${ORG_CREATE_USAGE}`);
    this.name = 'OrgCreateArgsError';
  }
}

const FLAGS: Record<string, string> = {
  name: '--name',
  ownerEmail: '--owner-email',
  ownerName: '--owner-name',
  timezone: '--timezone',
  currency: '--currency',
  slug: '--slug',
};

const schema = z.object({
  name: organizationNameSchema,
  ownerEmail: z.email('Enter a valid email address.').transform((v) => v.toLowerCase()),
  ownerName: personNameSchema.optional(),
  timezone: timezoneSchema.default(DEFAULT_ORGANIZATION_TIMEZONE),
  currency: currencySchema.default(DEFAULT_ORGANIZATION_CURRENCY),
  slug: organizationSlugSchema.optional(),
});

/** Parses the operator command that creates an organization and its owner (ADR-0012). */
export function parseOrgCreateArgs(argv: string[]): OrgCreateArgs {
  let values: Record<string, unknown>;
  try {
    ({ values } = parseArgs({
      args: argv,
      options: {
        name: { type: 'string' },
        'owner-email': { type: 'string' },
        'owner-name': { type: 'string' },
        timezone: { type: 'string' },
        currency: { type: 'string' },
        slug: { type: 'string' },
      },
      strict: true,
      allowPositionals: false,
    }));
  } catch (err) {
    throw new OrgCreateArgsError(err instanceof Error ? err.message : 'Invalid arguments');
  }

  const result = schema.safeParse({
    name: values['name'],
    ownerEmail: values['owner-email'],
    ownerName: values['owner-name'],
    timezone: values['timezone'],
    currency: values['currency'],
    slug: values['slug'],
  });
  if (!result.success) {
    const issue = result.error.issues[0];
    const flag = FLAGS[String(issue?.path[0])] ?? 'arguments';
    const message = issue?.code === 'invalid_type' ? 'Required.' : (issue?.message ?? 'Invalid.');
    throw new OrgCreateArgsError(`${flag}: ${message}`);
  }
  const { ownerName, slug, ...rest } = result.data;
  return {
    ...rest,
    ...(ownerName === undefined ? {} : { ownerName }),
    ...(slug === undefined ? {} : { slug }),
  };
}
