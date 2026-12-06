import { randomBytes } from 'node:crypto';
import type { EmailSender } from '@agova/notifications';
import { UserAlreadyExistsError } from './create-user';
import { INVITATION_TTL_SECONDS, invitationEmail, type InvitationOrganization } from './emails';
import type { Auth } from './index';
import { enabledProviders } from './providers';
import { RESET_IDENTIFIER_PREFIX } from './reset-links';

/** Where Better Auth sends the invitee after validating the link (the web app's reset page). */
export const INVITATION_CALLBACK_PATH = '/reset-password?invite=1';

export class UserNotFoundError extends Error {
  constructor() {
    super('No user with this email exists');
    this.name = 'UserNotFoundError';
  }
}

export class InvitationAlreadyAcceptedError extends Error {
  constructor() {
    super(
      'This user has already accepted the invitation (password or Google); they can use "Forgot your password?" instead',
    );
    this.name = 'InvitationAlreadyAcceptedError';
  }
}

export interface InvitedUser {
  id: string;
  email: string;
  name: string;
  expiresAt: Date;
}

type AuthContext = Awaited<Auth['$context']>;

/**
 * Creates a password-reset token for the user, valid for 72 hours, and emails it as an
 * invitation. The token is stored exactly as Better Auth's own reset route stores it, so the link
 * is validated by Better Auth (`/reset-password/:token`) and the password is set by its
 * `/reset-password` endpoint, which also creates the credential account. Re-check against
 * Better Auth's password routes on every upgrade; the invite integration tests follow the link.
 */
async function sendInvitation(
  auth: Auth,
  ctx: AuthContext,
  sender: EmailSender,
  user: { id: string; email: string; name: string },
  organization: InvitationOrganization | undefined,
  beforeSend?: () => Promise<void>,
): Promise<InvitedUser> {
  const token = randomBytes(24).toString('base64url');
  const expiresAt = new Date(Date.now() + INVITATION_TTL_SECONDS * 1000);
  await ctx.internalAdapter.createVerificationValue({
    identifier: `${RESET_IDENTIFIER_PREFIX}${token}`,
    value: user.id,
    expiresAt,
  });
  await beforeSend?.();
  const url = `${ctx.baseURL}/reset-password/${token}?callbackURL=${encodeURIComponent(
    INVITATION_CALLBACK_PATH,
  )}`;
  await sender.send(
    invitationEmail(user.email, user.name, url, {
      googleSignInURL: enabledProviders(auth).google
        ? new URL('/sign-in', ctx.baseURL).toString()
        : undefined,
      organization,
    }),
  );
  return { id: user.id, email: user.email, name: user.name, expiresAt };
}

/**
 * Invites a new user (ADR-0010): creates the account without a password, so nobody can sign in
 * until the invitee chooses one through the emailed link. Sending is awaited, so a failure reaches
 * the caller; the account then exists and `resendInvitation` sends a new link.
 */
export async function inviteUser(
  auth: Auth,
  sender: EmailSender,
  { email, name }: { email: string; name: string },
  organization?: InvitationOrganization,
): Promise<InvitedUser> {
  const ctx = await auth.$context;
  const normalizedEmail = email.trim().toLowerCase();
  if (await ctx.internalAdapter.findUserByEmail(normalizedEmail)) {
    throw new UserAlreadyExistsError();
  }
  const user = await ctx.internalAdapter.createUser(
    { email: normalizedEmail, name: name.trim(), emailVerified: false },
    { method: 'email-password' },
  );
  return sendInvitation(auth, ctx, sender, user, organization);
}

/**
 * Sends a new invitation link to a user who has not accepted yet: no password and no Google
 * account. Outstanding reset and invitation links for the user stop working.
 */
export async function resendInvitation(
  auth: Auth,
  sender: EmailSender,
  email: string,
  organization?: InvitationOrganization,
): Promise<InvitedUser> {
  const ctx = await auth.$context;
  const found = await ctx.internalAdapter.findUserByEmail(email.trim().toLowerCase(), {
    includeAccounts: true,
  });
  if (!found) throw new UserNotFoundError();
  if (hasAcceptedInvitation(found.accounts)) throw new InvitationAlreadyAcceptedError();

  await deleteResetLinks(ctx, found.user.id);
  return sendInvitation(auth, ctx, sender, found.user, organization, async () => {
    // Accepting with Google while this ran ends the links; a link created after that must not
    // survive (ADR-0011). Checked again after the token is stored, before the email is sent.
    if (hasAcceptedInvitation(await ctx.internalAdapter.findAccounts(found.user.id))) {
      await deleteResetLinks(ctx, found.user.id);
      throw new InvitationAlreadyAcceptedError();
    }
  });
}

/** A user has accepted once they have a password or any provider account. */
export function hasAcceptedInvitation(
  accounts: { providerId: string; password?: string | null }[],
): boolean {
  return accounts.some((a) => a.providerId !== 'credential' || Boolean(a.password));
}

async function deleteResetLinks(ctx: AuthContext, userId: string): Promise<void> {
  await ctx.adapter.deleteMany({
    model: 'verification',
    where: [
      { field: 'value', value: userId },
      { field: 'identifier', operator: 'starts_with', value: RESET_IDENTIFIER_PREFIX },
    ],
  });
}
