import { parseArgs } from 'node:util';
import { z } from 'zod';

export const EMAIL_TEST_USAGE = 'Usage: email-test --to <email>';

export class EmailTestArgsError extends Error {
  constructor(message: string) {
    super(`${message}\n${EMAIL_TEST_USAGE}`);
    this.name = 'EmailTestArgsError';
  }
}

const argsSchema = z.object({ to: z.email('--to must be a valid email address') });

export function parseEmailTestArgs(argv: string[]): { to: string } {
  let values: Record<string, unknown>;
  try {
    ({ values } = parseArgs({
      args: argv,
      options: { to: { type: 'string' } },
      strict: true,
      allowPositionals: false,
    }));
  } catch (err) {
    throw new EmailTestArgsError(err instanceof Error ? err.message : 'Invalid arguments');
  }
  const result = argsSchema.safeParse(values);
  if (!result.success) {
    const first = result.error.issues[0];
    throw new EmailTestArgsError(
      first?.code === 'invalid_type' ? '--to is required' : (first?.message ?? 'Invalid'),
    );
  }
  return result.data;
}

/** The test message: plain text, no links, nothing secret. */
export function testEmail(to: string, now: Date = new Date()) {
  return {
    to,
    subject: 'Kumpas test email',
    text: [
      'This is a test email from Kumpas.',
      '',
      `Sent at ${now.toISOString()} to confirm that email delivery is configured.`,
      'No action is needed.',
    ].join('\n'),
  };
}
