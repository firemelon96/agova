import { hasAcceptedInvitation } from '@agova/auth';
import type { PrismaClient } from '@agova/db';
import type { EmailMessage, EmailSender } from '@agova/notifications';
import { ownershipReceivedEmail, ownershipTransferredEmail } from './emails';
import { findMember, isUniqueViolation, MemberError, type Actor } from './members';
import { can } from './permissions';

/**
 * How recently the owner must have signed in to transfer ownership (owner decision, ADR-0012).
 * Measured from Better Auth's `session.createdAt`, which only sign-in sets: refreshing a session
 * does not change it and `/update-session` cannot. Enabling Better Auth's session cookie cache,
 * session `additionalFields`, or a plugin that creates sessions would change that; re-check this
 * (and the test that tries to update it) in the same change.
 */
export const RECENT_SIGN_IN_SECONDS = 15 * 60;

export interface OwnershipDeps {
  db: PrismaClient;
  sender: EmailSender;
  /** The web app's public origin, for links in emails. */
  webOrigin: string;
  /** Called when an email fails after the transfer was saved. Never receives the message. */
  onEmailError?: (error: unknown) => void;
}

const STALE = 'This member or the owner just changed. Reload and try again.';

/**
 * Makes another active member the owner; the current owner becomes an admin (ADR-0012 step 3).
 * Takes effect at once. `signedInAt` is when the actor's session was created: a stolen session
 * older than RECENT_SIGN_IN_SECONDS cannot move ownership.
 *
 * Both changes happen in one transaction, the old owner first: the one-owner index cannot be
 * deferred, so promoting first would collide with it. Each update applies only if the row still
 * has the role that was checked; otherwise nothing changes and the caller gets 409.
 */
export async function transferOwnership(
  { db, sender, webOrigin, onEmailError }: OwnershipDeps,
  actor: Actor,
  membershipId: string,
  signedInAt: Date,
): Promise<{ emailSent: boolean }> {
  const { organization } = actor.membership;
  if (!can(actor.membership.role, 'ownership:transfer')) {
    throw new MemberError('FORBIDDEN', 'Only the owner can transfer ownership');
  }
  if (Date.now() - signedInAt.getTime() > RECENT_SIGN_IN_SECONDS * 1000) {
    throw new MemberError(
      'REAUTH_REQUIRED',
      'For your security, sign out and sign in again, then transfer ownership.',
    );
  }
  const target = await findMember(db, actor, membershipId);
  if (target.user.id === actor.userId) {
    throw new MemberError('BAD_REQUEST', 'You are already the owner');
  }
  // Read before the transaction: accepting is one-way in practice (Better Auth will not unlink a
  // user's last sign-in method), so a member cannot become "invited" again in between.
  if (!hasAcceptedInvitation(target.user.accounts)) {
    throw new MemberError(
      'CONFLICT',
      'This person has not accepted their invitation yet. They can become owner once they have.',
    );
  }

  try {
    await db.$transaction(async (tx) => {
      const demoted = await tx.membership.updateMany({
        where: { id: actor.membership.id, organizationId: organization.id, role: 'OWNER' },
        data: { role: 'ADMIN' },
      });
      if (demoted.count === 0) throw new MemberError('CONFLICT', STALE);
      const promoted = await tx.membership.updateMany({
        where: { id: target.id, organizationId: organization.id, role: target.role },
        data: { role: 'OWNER' },
      });
      if (promoted.count === 0) throw new MemberError('CONFLICT', STALE);
    });
  } catch (err) {
    // A concurrent transfer that got past the guards still meets the one-owner index.
    if (isUniqueViolation(err)) throw new MemberError('CONFLICT', STALE);
    throw err;
  }

  // The transfer is saved: from here on nothing may fail the request.
  const send = (message: EmailMessage) => trySend(sender, message, onEmailError);
  const url = new URL(`/o/${organization.id}`, webOrigin).toString();
  const sent = await Promise.all([
    send(
      ownershipReceivedEmail(target.user.email, target.user.name, {
        organizationName: organization.name,
        previousOwnerName: actor.name,
        url,
      }),
    ),
    send(
      ownershipTransferredEmail(actor.email, actor.name, {
        organizationName: organization.name,
        newOwnerName: target.user.name,
        url,
      }),
    ),
  ]);
  return { emailSent: sent.every(Boolean) };
}

/**
 * A failed email does not undo the transfer; the response says so (ADR-0012). Unlike adding a
 * member, any error counts as a failed send, so a transfer that took effect is never reported as
 * a 500.
 */
async function trySend(
  sender: EmailSender,
  message: EmailMessage,
  onEmailError: ((error: unknown) => void) | undefined,
): Promise<boolean> {
  try {
    await sender.send(message);
    return true;
  } catch (err) {
    onEmailError?.(err);
    return false;
  }
}
