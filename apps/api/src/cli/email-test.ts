// Operator command: sends one test email through the configured transport (ADR-0010), to
// confirm the Resend key, sender domain, and DNS records work.
//
//   Local:      pnpm --filter @agova/api email:test --to you@example.com
//   Container:  docker compose exec api node dist/email-test.js --to you@example.com
import { EmailSendError } from '@agova/notifications';
import { createEmailSender } from '../email';
import { EnvError, parseEnv } from '../env';
import { EmailTestArgsError, parseEmailTestArgs, testEmail } from './email-test-args';

async function main(): Promise<number> {
  let to: string;
  let env;
  try {
    ({ to } = parseEmailTestArgs(process.argv.slice(2)));
    env = parseEnv(process.env);
  } catch (err) {
    if (err instanceof EmailTestArgsError || err instanceof EnvError) {
      console.error(err.message);
      return 1;
    }
    throw err;
  }

  try {
    const { id } = await createEmailSender(env).send(testEmail(to));
    if (env.EMAIL_TRANSPORT === 'resend') {
      console.log(`Sent through Resend (message ID ${id}). Check the inbox and spam folder.`);
    } else {
      console.log(`EMAIL_TRANSPORT is "outbox": message written to ${id}`);
    }
    return 0;
  } catch (err) {
    // EmailSendError messages never contain the key or the recipient.
    console.error(
      err instanceof EmailSendError
        ? err.message
        : `Failed to send (${err instanceof Error ? err.name : 'unknown error'}).`,
    );
    return 1;
  }
}

main().then(
  (code) => process.exit(code),
  () => {
    console.error('Failed to send the test email.');
    process.exit(1);
  },
);
