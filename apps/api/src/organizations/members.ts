import {
  hasAcceptedInvitation,
  InvitationAlreadyAcceptedError,
  inviteUser,
  resendInvitation,
  type Auth,
} from '@agova/auth';
import type { PrismaClient } from '@agova/db';
import { EmailSendError, type EmailSender } from '@agova/notifications';
import type { AddMemberRequest, AssignableRole, Member, OrganizationRole } from '@agova/validation';
import { DomainError, type DomainErrorCode } from '../http';
import type { Tx } from '../bookings/bookings';
import { queueEmails } from '../outbox/outbox';
import { adminChangedEmail, memberAddedEmail, type SupportContact } from './emails';
import { can, canChangeRole, canManageRole, canRemove } from './permissions';
import { isRecentSignIn } from './recent-sign-in';
import type { MembershipWithOrganization } from './service';

/** Additions and invitation resends one person may make per hour, across organizations (ADR-0012). */
export const MEMBER_ADDITIONS_PER_HOUR = 20;

/** Member emails one address may receive per hour, from anyone. Stops inbox flooding. */
export const MEMBER_EMAILS_PER_ADDRESS_PER_HOUR = 3;

export type MemberErrorCode = DomainErrorCode;

export class MemberError extends DomainError {
  constructor(code: MemberErrorCode, message: string) {
    super(code, message);
    this.name = 'MemberError';
  }
}

/** The signed-in member acting on their organization, from requireMembership. */
export interface Actor {
  userId: string;
  name: string;
  email: string;
  membership: MembershipWithOrganization;
}

export interface MemberDeps {
  db: PrismaClient;
  auth: Auth;
  sender: EmailSender;
  /** The web app's public origin, for links in emails. */
  webOrigin: string;
  /** AGOVA's support contact, named in the admin warning when set. */
  support?: SupportContact;
}

const memberSelect = {
  id: true,
  role: true,
  createdAt: true,
  user: {
    select: {
      id: true,
      name: true,
      email: true,
      emailVerified: true,
      accounts: { select: { providerId: true, password: true } },
    },
  },
} as const;

export type MemberRow = {
  id: string;
  role: OrganizationRole;
  createdAt: Date;
  user: {
    id: string;
    name: string;
    email: string;
    emailVerified: boolean;
    accounts: { providerId: string; password: string | null }[];
  };
};

/**
 * What a change of an admin by someone else leaves to send (owner decision, 2026-12-08): the
 * admin's email, saved with the change (`emailIds`, sent after the answer and retried), or
 * `notEmailed` when their address is not verified. A stolen owner account could otherwise
 * quietly remove the people warned about PayMongo changes (ADR-0005).
 */
export interface AdminChangeEmail {
  emailIds: string[];
  notEmailed: boolean;
}

const NO_ADMIN_CHANGE: AdminChangeEmail = { emailIds: [], notEmailed: false };

/** Removing or demoting another admin needs a recent sign-in, checked before anything changes. */
function requireRecentSignInFor(signedInAt: Date, then: string): void {
  if (!isRecentSignIn(signedInAt)) {
    throw new MemberError(
      'REAUTH_REQUIRED',
      `For your security, sign out and sign in again, then ${then}.`,
    );
  }
}

/** Saves the admin's email in the transaction of the change. */
async function queueAdminChangeEmail(
  tx: Tx,
  webOrigin: string,
  actor: Actor,
  target: MemberRow,
  action: 'REMOVED' | 'DEMOTED',
  support: SupportContact | undefined,
): Promise<AdminChangeEmail> {
  if (!target.user.emailVerified) return { emailIds: [], notEmailed: true };
  const { organization } = actor.membership;
  const message = adminChangedEmail(target.user.email, target.user.name, {
    action,
    organizationName: organization.name,
    byName: actor.name,
    at: new Date(),
    timezone: organization.timezone,
    url: new URL(`/o/${organization.id}`, webOrigin).toString(),
    ...(support ? { support } : {}),
  });
  const emailIds = await queueEmails(tx, organization.id, 'ADMIN_CHANGE', [message]);
  return { emailIds, notEmailed: false };
}

const ROLE_ORDER: Record<OrganizationRole, number> = { OWNER: 0, ADMIN: 1, STAFF: 2 };
const OTHER_ROLE: Record<AssignableRole, AssignableRole> = { ADMIN: 'STAFF', STAFF: 'ADMIN' };

/** Shapes a row for the actor. Password hashes are only read to compute the status. */
export function toMember(row: MemberRow, actor: Actor): Member {
  const actorRole = actor.membership.role;
  const isYou = row.user.id === actor.userId;
  const invited = !hasAcceptedInvitation(row.user.accounts);
  return {
    membershipId: row.id,
    userId: row.user.id,
    name: row.user.name,
    email: row.user.email,
    role: row.role,
    status: invited ? 'invited' : 'active',
    joinedAt: row.createdAt.toISOString(),
    isYou,
    canChangeRole:
      row.role !== 'OWNER' && !isYou && canChangeRole(actorRole, row.role, OTHER_ROLE[row.role]),
    canRemove: canRemove(actorRole, row.role, isYou),
    canResendInvitation: invited && !isYou && canManageRole(actorRole, row.role),
    // Only to someone who has proven the address is theirs (ADR-0012 step 3).
    canTransferOwnership: !invited && !isYou && can(actorRole, 'ownership:transfer'),
  };
}

/** Finds a member of the actor's organization. The organization comes from the membership. */
export async function findMember(
  db: PrismaClient,
  actor: Actor,
  membershipId: string,
): Promise<MemberRow> {
  const row = await db.membership.findFirst({
    where: { id: membershipId, organizationId: actor.membership.organization.id },
    select: memberSelect,
  });
  if (!row) throw new MemberError('NOT_FOUND', 'Member not found');
  return row;
}

export async function listMembers(db: PrismaClient, actor: Actor): Promise<Member[]> {
  const rows = await db.membership.findMany({
    where: { organizationId: actor.membership.organization.id },
    select: memberSelect,
  });
  return rows
    .map((row) => toMember(row, actor))
    .sort(
      (a, b) =>
        ROLE_ORDER[a.role] - ROLE_ORDER[b.role] ||
        a.name.localeCompare(b.name) ||
        a.email.localeCompare(b.email),
    );
}

/**
 * Reserves one member email for the actor before anything is created or sent (ADR-0012). The
 * events outlive memberships, so removing people does not reset the limit, and a per-actor
 * advisory lock makes the count and the insert atomic. A reserved slot is not given back if the
 * addition then fails.
 */
export async function reserveMemberEmail(
  db: PrismaClient,
  actor: Actor,
  targetEmail: string,
  kind: 'ADDED' | 'INVITATION_RESENT',
): Promise<void> {
  const since = new Date(Date.now() - 60 * 60 * 1000);
  await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${actor.userId}, 0))`;
    const byActor = await tx.memberEmailEvent.count({
      where: { actorUserId: actor.userId, createdAt: { gte: since } },
    });
    if (byActor >= MEMBER_ADDITIONS_PER_HOUR) {
      throw new MemberError('RATE_LIMITED', 'Too many members added in the last hour. Try later.');
    }
    const toAddress = await tx.memberEmailEvent.count({
      where: { targetEmail, createdAt: { gte: since } },
    });
    if (toAddress >= MEMBER_EMAILS_PER_ADDRESS_PER_HOUR) {
      throw new MemberError(
        'RATE_LIMITED',
        'This person was emailed several times in the last hour. Try later.',
      );
    }
    await tx.memberEmailEvent.create({
      data: {
        actorUserId: actor.userId,
        organizationId: actor.membership.organization.id,
        targetEmail,
        kind,
      },
    });
  });
}

export function isUniqueViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && 'code' in err && err.code === 'P2002';
}

/**
 * Adds someone to the actor's organization (ADR-0012 step 2). An existing account is added at
 * once and told by email; anyone else is invited to AGOVA by email (ADR-0010). A failed email
 * does not undo the addition: `emailSent` is false and the caller can resend an invitation.
 */
export async function addMember(
  { db, auth, sender, webOrigin }: MemberDeps,
  actor: Actor,
  { email, name, role }: AddMemberRequest,
): Promise<{ member: Member; emailSent: boolean }> {
  const { organization } = actor.membership;
  if (!canManageRole(actor.membership.role, role)) {
    throw new MemberError('FORBIDDEN', 'Your role cannot add members with this role');
  }
  const existing = await db.user.findUnique({ where: { email }, select: { id: true, name: true } });
  if (existing) {
    const already = await db.membership.findUnique({
      where: { organizationId_userId: { organizationId: organization.id, userId: existing.id } },
      select: { id: true },
    });
    if (already) throw new MemberError('CONFLICT', 'This person is already a member');
  }
  await reserveMemberEmail(db, actor, email, 'ADDED');

  const invitation = { name: organization.name, inviterName: actor.name };
  let userId = existing?.id;
  let emailSent = true;
  if (!userId) {
    try {
      userId = (await inviteUser(auth, sender, { email, name }, invitation)).id;
    } catch (err) {
      if (!(err instanceof EmailSendError)) throw err;
      // The account was created; only the email failed.
      emailSent = false;
      userId = (await db.user.findUniqueOrThrow({ where: { email }, select: { id: true } })).id;
    }
  }

  let row: MemberRow;
  try {
    row = await db.membership.create({
      data: { organizationId: organization.id, userId, role, addedById: actor.userId },
      select: memberSelect,
    });
  } catch (err) {
    if (isUniqueViolation(err))
      throw new MemberError('CONFLICT', 'This person is already a member');
    throw err;
  }

  if (existing) {
    try {
      await sender.send(
        memberAddedEmail(email, existing.name, {
          organizationName: organization.name,
          inviterName: actor.name,
          role,
          url: new URL(`/o/${organization.id}`, webOrigin).toString(),
        }),
      );
    } catch (err) {
      if (!(err instanceof EmailSendError)) throw err;
      emailSent = false;
    }
  }
  return { member: toMember(row, actor), emailSent };
}

/** Changes a member between ADMIN and STAFF. Only roles the actor may manage, never the owner. */
export async function changeMemberRole(
  { db, webOrigin, support }: Pick<MemberDeps, 'db' | 'webOrigin' | 'support'>,
  actor: Actor,
  membershipId: string,
  role: AssignableRole,
  signedInAt: Date,
): Promise<{ member: Member; adminEmail: AdminChangeEmail }> {
  const target = await findMember(db, actor, membershipId);
  if (target.user.id === actor.userId || !canChangeRole(actor.membership.role, target.role, role)) {
    throw new MemberError('FORBIDDEN', 'Your role cannot change this member’s role');
  }
  const demotesAdmin = target.role === 'ADMIN' && role === 'STAFF';
  if (demotesAdmin) requireRecentSignInFor(signedInAt, 'change this admin’s role');
  // The change and its email together.
  const adminEmail = await db.$transaction(async (tx) => {
    // Only if the member is still in this organization with the role we checked.
    const { count } = await tx.membership.updateMany({
      where: { id: target.id, organizationId: actor.membership.organization.id, role: target.role },
      data: { role },
    });
    if (count === 0)
      throw new MemberError('CONFLICT', 'This member just changed. Reload and try again.');
    return demotesAdmin
      ? queueAdminChangeEmail(tx, webOrigin, actor, target, 'DEMOTED', support)
      : NO_ADMIN_CHANGE;
  });
  return { member: toMember({ ...target, role }, actor), adminEmail };
}

/**
 * Removes a member, or lets a member leave. The owner can do neither (ADR-0012). Removing another
 * admin needs a recent sign-in; leaving never does.
 */
export async function removeMember(
  { db, webOrigin, support }: Pick<MemberDeps, 'db' | 'webOrigin' | 'support'>,
  actor: Actor,
  membershipId: string,
  signedInAt: Date,
): Promise<{ removedRole: OrganizationRole; left: boolean; adminEmail: AdminChangeEmail }> {
  const target = await findMember(db, actor, membershipId);
  const isSelf = target.user.id === actor.userId;
  if (!canRemove(actor.membership.role, target.role, isSelf)) {
    throw new MemberError(
      'FORBIDDEN',
      target.role === 'OWNER'
        ? 'The owner cannot be removed or leave. Transfer ownership first.'
        : 'Your role cannot remove this member',
    );
  }
  const removesAdmin = target.role === 'ADMIN' && !isSelf;
  if (removesAdmin) requireRecentSignInFor(signedInAt, 'remove this admin');
  const adminEmail = await db.$transaction(async (tx) => {
    // Scoped again by organization, in case the row moved between the read and the delete.
    const { count } = await tx.membership.deleteMany({
      // Only if the member still has the role we checked; canRemove already refused the owner.
      where: { id: target.id, organizationId: actor.membership.organization.id, role: target.role },
    });
    if (count === 0)
      throw new MemberError('CONFLICT', 'This member just changed. Reload and try again.');
    return removesAdmin
      ? queueAdminChangeEmail(tx, webOrigin, actor, target, 'REMOVED', support)
      : NO_ADMIN_CHANGE;
  });
  return { removedRole: target.role, left: isSelf, adminEmail };
}

/** Sends a new AGOVA invitation to a member who has not accepted yet. False if the email failed. */
export async function resendMemberInvitation(
  { db, auth, sender }: MemberDeps,
  actor: Actor,
  membershipId: string,
): Promise<boolean> {
  const target = await findMember(db, actor, membershipId);
  if (target.user.id === actor.userId || !canManageRole(actor.membership.role, target.role)) {
    throw new MemberError('FORBIDDEN', 'Your role cannot resend this invitation');
  }
  if (hasAcceptedInvitation(target.user.accounts)) {
    throw new MemberError('CONFLICT', 'This member has already accepted');
  }
  await reserveMemberEmail(db, actor, target.user.email, 'INVITATION_RESENT');
  try {
    await resendInvitation(auth, sender, target.user.email, {
      name: actor.membership.organization.name,
      inviterName: actor.name,
    });
    return true;
  } catch (err) {
    if (err instanceof InvitationAlreadyAcceptedError) {
      throw new MemberError('CONFLICT', 'This member has already accepted');
    }
    if (err instanceof EmailSendError) return false;
    throw err;
  }
}
