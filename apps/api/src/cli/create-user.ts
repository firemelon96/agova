// Operator command: invites a user by email while public sign-up is disabled (ADR-0009,
// ADR-0010). The invitee sets their own password through the emailed link; no password is ever
// printed or handed over.
//
//   Local:      pnpm --filter @agova/api user:create --email person@example.com --name "Person"
//               pnpm --filter @agova/api user:create --resend --email person@example.com
//   Container:  docker compose exec api node dist/create-user.js --email ... --name ...
import {
  createAuth,
  InvitationAlreadyAcceptedError,
  inviteUser,
  resendInvitation,
  UserAlreadyExistsError,
  UserNotFoundError,
  type InvitedUser,
} from '@agova/auth';
import { createDbClient } from '@agova/db';
import { EmailSendError } from '@agova/notifications';
import { createEmailSender } from '../email';
import { EnvError, parseEnv } from '../env';
import { CreateUserArgsError, parseCreateUserArgs, type CreateUserArgs } from './create-user-args';

async function main(): Promise<number> {
  let args: CreateUserArgs;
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
  const sender = createEmailSender(env);
  try {
    const auth = createAuth({
      db,
      secret: env.BETTER_AUTH_SECRET,
      baseURL: env.BETTER_AUTH_URL,
      trustedOrigins: [env.BETTER_AUTH_URL],
      emailSender: sender,
      // Only so the invitation email can mention Google sign-in (ADR-0011).
      google: env.google,
      onEmailError: () => console.error('An account email failed to send.'),
    });
    let invited: InvitedUser;
    try {
      invited =
        args.mode === 'invite'
          ? await inviteUser(auth, sender, { email: args.email, name: args.name })
          : await resendInvitation(auth, sender, args.email);
    } catch (err) {
      if (err instanceof EmailSendError) {
        // The account exists (or already existed); only the email failed.
        console.error(`${err.message}. Run again with --resend --email ${args.email}`);
        return 1;
      }
      throw err;
    }
    console.log(
      `Invitation sent to ${invited.email} (user id ${invited.id}). ` +
        `The link expires ${invited.expiresAt.toISOString()}.`,
    );
    if (env.EMAIL_TRANSPORT === 'outbox') {
      console.log('EMAIL_TRANSPORT is "outbox": the email was written to the .outbox folder.');
    }
    return 0;
  } catch (err) {
    if (
      err instanceof UserAlreadyExistsError ||
      err instanceof UserNotFoundError ||
      err instanceof InvitationAlreadyAcceptedError
    ) {
      console.error(err.message);
      return 1;
    }
    // Print only the error type: driver messages can include connection details.
    console.error(`Failed to invite user (${err instanceof Error ? err.name : 'unknown error'}).`);
    return 1;
  } finally {
    await db.$disconnect();
  }
}

main().then(
  (code) => process.exit(code),
  () => {
    console.error('Failed to invite user.');
    process.exit(1);
  },
);
