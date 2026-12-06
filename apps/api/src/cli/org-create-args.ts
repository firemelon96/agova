import { parseArgs } from 'node:util';
import {
  DEFAULT_ORGANIZATION_TIMEZONE,
  organizationNameSchema,
  timezoneSchema,
} from '@agova/validation';
import { z } from 'zod';

export const ORG_CREATE_USAGE = [
  'Usage: org-create --name <organization name> --owner-email <email>',
  '                  [--owner-name <name>] [--timezone <IANA timezone>]',
  '  --owner-name   required when the owner has no AGOVA account yet; they are invited by email',
  `  --timezone     defaults to ${DEFAULT_ORGANIZATION_TIMEZONE}`,
].join('\n');

export interface OrgCreateArgs {
  name: string;
  ownerEmail: string;
  ownerName?: string;
  timezone: string;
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
};

const schema = z.object({
  name: organizationNameSchema,
  ownerEmail: z.email('Enter a valid email address.').transform((v) => v.toLowerCase()),
  ownerName: z
    .string()
    .trim()
    .min(1, 'Cannot be empty.')
    .max(200, 'Use at most 200 characters.')
    .optional(),
  timezone: timezoneSchema.default(DEFAULT_ORGANIZATION_TIMEZONE),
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
  });
  if (!result.success) {
    const issue = result.error.issues[0];
    const flag = FLAGS[String(issue?.path[0])] ?? 'arguments';
    const message = issue?.code === 'invalid_type' ? 'Required.' : (issue?.message ?? 'Invalid.');
    throw new OrgCreateArgsError(`${flag}: ${message}`);
  }
  const { ownerName, ...rest } = result.data;
  return ownerName === undefined ? rest : { ...rest, ownerName };
}
