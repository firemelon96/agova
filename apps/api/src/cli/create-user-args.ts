import { parseArgs } from 'node:util';
import { PERSON_NAME_MAX_LENGTH, personNameSchema } from '@agova/validation';
import { z } from 'zod';

export const CREATE_USER_USAGE = [
  'Usage: create-user --email <email> --name <name>   invite a new user by email',
  '       create-user --resend --email <email>        send a new invitation link',
].join('\n');

const email = z.email('--email must be a valid email address');
const name = z
  .string()
  .trim()
  .min(1, '--name is required')
  .max(PERSON_NAME_MAX_LENGTH, '--name is too long')
  .refine((value) => personNameSchema.safeParse(value).success, '--name must be on one line');

export type CreateUserArgs =
  { mode: 'invite'; email: string; name: string } | { mode: 'resend'; email: string };

export class CreateUserArgsError extends Error {
  constructor(message: string) {
    super(`${message}\n${CREATE_USER_USAGE}`);
    this.name = 'CreateUserArgsError';
  }
}

function firstMessage(error: z.ZodError): string {
  const first = error.issues[0];
  const field = String(first?.path[0] ?? 'arguments');
  return first?.code === 'invalid_type' ? `--${field} is required` : (first?.message ?? 'Invalid');
}

/**
 * Parses the operator command's arguments. There is no --password option: invitees choose their
 * own password through the emailed link (ADR-0010).
 */
export function parseCreateUserArgs(argv: string[]): CreateUserArgs {
  let values: Record<string, unknown>;
  try {
    ({ values } = parseArgs({
      args: argv,
      options: {
        email: { type: 'string' },
        name: { type: 'string' },
        resend: { type: 'boolean' },
      },
      strict: true,
      allowPositionals: false,
    }));
  } catch (err) {
    throw new CreateUserArgsError(err instanceof Error ? err.message : 'Invalid arguments');
  }

  if (values['resend'] === true) {
    if (values['name'] !== undefined) {
      throw new CreateUserArgsError('--name cannot be used with --resend');
    }
    const result = z.object({ email }).safeParse(values);
    if (!result.success) throw new CreateUserArgsError(firstMessage(result.error));
    return { mode: 'resend', email: result.data.email };
  }

  const result = z.object({ email, name }).safeParse(values);
  if (!result.success) throw new CreateUserArgsError(firstMessage(result.error));
  return { mode: 'invite', ...result.data };
}
