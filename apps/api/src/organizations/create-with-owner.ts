import { inviteUser, type Auth } from '@agova/auth';
import type { PrismaClient } from '@agova/db';
import { EmailSendError, type EmailSender } from '@agova/notifications';
import { createOrganization, SlugTakenError, type CreatedOrganization } from './service';

export class OwnerNotFoundError extends Error {
  constructor(email: string) {
    super(`No AGOVA account uses ${email}. Add --owner-name to invite them.`);
    this.name = 'OwnerNotFoundError';
  }
}

export interface OrganizationWithOwner {
  organization: CreatedOrganization & { slug: string | null };
  owner: { id: string; email: string };
  /** How the owner was set up: an existing account, or a new account invited by email. */
  ownerStatus: 'existing' | 'invited' | 'invitation-failed';
  /** When the invitation link expires, if one was sent. */
  invitationExpiresAt?: Date;
}

/**
 * Creates an organization and makes the owner its OWNER (ADR-0012). An owner without an account
 * is invited first (ADR-0010). If that email fails, the account exists anyway, so the
 * organization is still created and the operator resends the invitation; nothing is left half
 * done.
 */
export async function createOrganizationWithOwner(
  { db, auth, sender }: { db: PrismaClient; auth: Auth; sender: EmailSender },
  input: {
    name: string;
    timezone: string;
    currency?: string;
    slug?: string;
    ownerEmail: string;
    ownerName?: string;
  },
): Promise<OrganizationWithOwner> {
  const email = input.ownerEmail.trim().toLowerCase();
  // Before anyone is invited: a taken address would otherwise fail after the email went out.
  // createOrganization still refuses one taken in the meantime.
  if (
    input.slug &&
    (await db.organization.findUnique({ where: { slug: input.slug }, select: { id: true } }))
  ) {
    throw new SlugTakenError(input.slug);
  }
  let owner = await db.user.findUnique({ where: { email }, select: { id: true, email: true } });
  let ownerStatus: OrganizationWithOwner['ownerStatus'] = 'existing';
  let invitationExpiresAt: Date | undefined;

  if (!owner) {
    if (input.ownerName === undefined) throw new OwnerNotFoundError(email);
    try {
      const invited = await inviteUser(auth, sender, { email, name: input.ownerName });
      owner = { id: invited.id, email: invited.email };
      ownerStatus = 'invited';
      invitationExpiresAt = invited.expiresAt;
    } catch (err) {
      if (!(err instanceof EmailSendError)) throw err;
      owner = await db.user.findUniqueOrThrow({
        where: { email },
        select: { id: true, email: true },
      });
      ownerStatus = 'invitation-failed';
    }
  }

  const organization = await createOrganization(db, {
    name: input.name,
    timezone: input.timezone,
    ...(input.currency ? { currency: input.currency } : {}),
    ...(input.slug ? { slug: input.slug } : {}),
    ownerUserId: owner.id,
  });
  return {
    organization,
    owner,
    ownerStatus,
    ...(invitationExpiresAt ? { invitationExpiresAt } : {}),
  };
}
