// Operator command: creates an email/password account while public sign-up is disabled
// (invite-only, ADR-0009). Prints a generated temporary password once, to stdout only.
//
//   Local:      pnpm --filter @agova/api user:create --email person@example.com --name "Person"
//   Container:  docker compose exec api node dist/create-user.js --email ... --name ...
import { createAuth, createCredentialUser, UserAlreadyExistsError } from '@agova/auth';
import { createDbClient } from '@agova/db';
import { createEmailSender } from '../email';
import { EnvError, parseEnv } from '../env';
import {
  CreateUserArgsError,
  generateTemporaryPassword,
  parseCreateUserArgs,
} from './create-user-args';

async function main(): Promise<number> {
  let args;
  let env;
  try {
    args = parseCreateUserArgs(process.argv.slice(2));
    env = parseEnv(process.env);
  } catch (err) {
    if (err instanceof CreateUserArgsError || err instanceof EnvError) {
      console.error(err.message);
      return 1;
    }
    throw err;
  }

  const db = createDbClient(env.DATABASE_URL);
  try {
    const auth = createAuth({
      db,
      secret: env.BETTER_AUTH_SECRET,
      baseURL: env.BETTER_AUTH_URL,
      trustedOrigins: [env.BETTER_AUTH_URL],
      emailSender: createEmailSender(env),
      onEmailError: () => console.error('An account email failed to send.'),
    });
    const password = generateTemporaryPassword();
    const user = await createCredentialUser(auth, { ...args, password });
    console.log(`Created user ${user.email} (id ${user.id}).`);
    console.log(`Temporary password, shown only once: ${password}`);
    console.log('Share it over a secure channel. It is not stored anywhere else in plain text.');
    return 0;
  } catch (err) {
    if (err instanceof UserAlreadyExistsError) {
      console.error(err.message);
      return 1;
    }
    // Print only the error type: driver messages can include connection details.
    console.error(`Failed to create user (${err instanceof Error ? err.name : 'unknown error'}).`);
    return 1;
  } finally {
    await db.$disconnect();
  }
}

main().then(
  (code) => process.exit(code),
  () => {
    console.error('Failed to create user.');
    process.exit(1);
  },
);
