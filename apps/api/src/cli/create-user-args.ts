import { randomBytes } from 'node:crypto';
import { parseArgs } from 'node:util';
import { z } from 'zod';

export const CREATE_USER_USAGE = 'Usage: create-user --email <email> --name <name>';

const argsSchema = z.object({
  email: z.email('--email must be a valid email address'),
  name: z.string().trim().min(1, '--name is required').max(200, '--name is too long'),
});

export type CreateUserArgs = z.infer<typeof argsSchema>;

export class CreateUserArgsError extends Error {
  constructor(message: string) {
    super(`${message}\n${CREATE_USER_USAGE}`);
    this.name = 'CreateUserArgsError';
  }
}

/**
 * Parses the operator command's arguments. There is deliberately no --password option: the
 * password is generated, so it never lands in shell history or process listings.
 */
export function parseCreateUserArgs(argv: string[]): CreateUserArgs {
  let values: Record<string, unknown>;
  try {
    ({ values } = parseArgs({
      args: argv,
      options: { email: { type: 'string' }, name: { type: 'string' } },
      strict: true,
      allowPositionals: false,
    }));
  } catch (err) {
    throw new CreateUserArgsError(err instanceof Error ? err.message : 'Invalid arguments');
  }
  const result = argsSchema.safeParse(values);
  if (!result.success) {
    const first = result.error.issues[0];
    const name = String(first?.path[0] ?? 'arguments');
    const message =
      first?.code === 'invalid_type' ? `--${name} is required` : (first?.message ?? 'Invalid');
    throw new CreateUserArgsError(message);
  }
  return result.data;
}

/** A random temporary password: 18 bytes (144 bits) as 24 base64url characters. */
export function generateTemporaryPassword(): string {
  return randomBytes(18).toString('base64url');
}
