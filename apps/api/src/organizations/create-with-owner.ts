import { inviteUser, type Auth } from '@agova/auth';
import type { PrismaClient } from '@agova/db';
import { EmailSendError, type EmailSender } from '@agova/notifications';
import {
  availableSlug,
  createOrganization,
  SlugTakenError,
  type CreatedOrganization,
} from './service';

const SLUG_ATTEMPTS = 5;

export class OwnerNotFoundError extends Error {
  constructor(email: string) {
    super(`No Kumpas account uses ${email}. Add --owner-name to invite them.`);
    this.name = 'OwnerNotFoundError';
  }
}

export interface OrganizationWithOwner {
  organization: CreatedOrganization;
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
 * done. Without a slug, the organization's address is made from its name (owner decision,
 * 2026-12-07): the first free one of `name`, `name-2`, `name-3` and so on.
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

  const create = (slug: string) =>
    createOrganization(db, {
      name: input.name,
      timezone: input.timezone,
      ...(input.currency ? { currency: input.currency } : {}),
      slug,
      ownerUserId: owner.id,
    });
  let organization: CreatedOrganization;
  if (input.slug) {
    organization = await create(input.slug);
  } else {
    // Another organization may take the free address first; pick the next one and try again.
    for (let attempt = 1; ; attempt++) {
      try {
        organization = await create(await availableSlug(db, input.name));
        break;
      } catch (err) {
        if (!(err instanceof SlugTakenError) || attempt >= SLUG_ATTEMPTS) throw err;
      }
    }
  }
  return {
    organization,
    owner,
    ownerStatus,
    ...(invitationExpiresAt ? { invitationExpiresAt } : {}),
  };
}
