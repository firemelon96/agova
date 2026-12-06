// Operator command: creates an organization and its owner (ADR-0012). Only the operator creates
// organizations in the pilot. An owner without an AGOVA account is invited by email (ADR-0010).
//
//   Local:      pnpm --filter @agova/api org:create --name "Island Tours" \
//                 --owner-email owner@example.com [--owner-name "Owner"] [--timezone Asia/Manila] \
//                 [--currency PHP] [--slug island-tours]
//   Container:  docker compose exec api node dist/org-create.js --name ... --owner-email ...
import { createAuth } from '@agova/auth';
import { createDbClient } from '@agova/db';
import { createEmailSender } from '../email';
import { EnvError, parseEnv } from '../env';
import {
  createOrganizationWithOwner,
  OwnerNotFoundError,
} from '../organizations/create-with-owner';
import { SlugTakenError } from '../organizations/service';
import { OrgCreateArgsError, parseOrgCreateArgs, type OrgCreateArgs } from './org-create-args';

async function main(): Promise<number> {
  let args: OrgCreateArgs;
  let env;
  try {
    args = parseOrgCreateArgs(process.argv.slice(2));
    env = parseEnv(process.env);
  } catch (err) {
    if (err instanceof OrgCreateArgsError || err instanceof EnvError) {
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
      // Only so an invitation email can mention Google sign-in (ADR-0011).
      google: env.google,
      onEmailError: () => console.error('An account email failed to send.'),
    });
    const result = await createOrganizationWithOwner({ db, auth, sender }, args);
    const { organization, owner } = result;
    console.log(
      `Created organization "${organization.name}" (id ${organization.id}, ` +
        `timezone ${organization.timezone}, currency ${organization.currency}) owned by ${owner.email}.`,
    );
    if (organization.slug) console.log(`Public booking page: /b/${organization.slug}`);
    if (result.ownerStatus === 'existing' && args.ownerName !== undefined) {
      console.log('The owner already had an account, so --owner-name was not used.');
    }
    if (result.ownerStatus === 'invited' && result.invitationExpiresAt) {
      console.log(
        `Invitation sent to ${owner.email}. The link expires ` +
          `${result.invitationExpiresAt.toISOString()}.`,
      );
      if (env.EMAIL_TRANSPORT === 'outbox') {
        console.log('EMAIL_TRANSPORT is "outbox": the email was written to the .outbox folder.');
      }
    }
    if (result.ownerStatus === 'invitation-failed') {
      console.error(
        'The organization was created, but the invitation email failed to send. ' +
          'Do not run org:create again. Send a new link with: ' +
          `user:create --resend --email ${owner.email}`,
      );
      return 1;
    }
    return 0;
  } catch (err) {
    if (err instanceof OwnerNotFoundError || err instanceof SlugTakenError) {
      console.error(err.message);
      return 1;
    }
    // Print only the error type: driver messages can include connection details.
    console.error(
      `Failed to create the organization (${err instanceof Error ? err.name : 'unknown error'}).`,
    );
    return 1;
  } finally {
    await db.$disconnect();
  }
}

main().then(
  (code) => process.exit(code),
  () => {
    console.error('Failed to create the organization.');
    process.exit(1);
  },
);
