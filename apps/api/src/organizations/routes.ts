import type { Auth } from '@agova/auth';
import type { PrismaClient } from '@agova/db';
import type { EmailSender } from '@agova/notifications';
import {
  addMemberRequestSchema,
  changeMemberRoleRequestSchema,
  membershipIdSchema,
  transferOwnershipRequestSchema,
  type MemberResponse,
  type MembersResponse,
  type OrganizationResponse,
  type OrganizationsResponse,
  type TransferOwnershipResponse,
} from '@agova/validation';
import { Router, type Request, type Response } from 'express';
import type { z } from 'zod';
import { getSession, requireSession } from '../auth/session';
import { sendError } from '../errors';
import {
  addMember,
  changeMemberRole,
  listMembers,
  MemberError,
  removeMember,
  resendMemberInvitation,
  type Actor,
  type MemberDeps,
} from './members';
import { getMembership, requireMembership, requirePermission } from './membership';
import { transferOwnership } from './ownership';
import { permissionsFor } from './permissions';
import { listOrganizations } from './service';

export interface OrganizationsRouterDeps {
  auth: Auth;
  db: PrismaClient;
  emailSender: EmailSender;
  /** The web app's public origin (BETTER_AUTH_URL), for links in emails. */
  webOrigin: string;
}

const STATUS: Record<MemberError['code'], number> = {
  BAD_REQUEST: 400,
  NOT_FOUND: 404,
  FORBIDDEN: 403,
  CONFLICT: 409,
  RATE_LIMITED: 429,
  REAUTH_REQUIRED: 403,
};

function actorOf(res: Response): Actor {
  const { user } = getSession(res);
  return { userId: user.id, name: user.name, email: user.email, membership: getMembership(res) };
}

/** Parses the body with a shared schema; on failure answers 400 with the first message. */
function parseBody<T extends z.ZodType>(schema: T, req: Request, res: Response): z.infer<T> | null {
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    sendError(res, 400, 'BAD_REQUEST', parsed.error.issues[0]?.message ?? 'Invalid request');
    return null;
  }
  return parsed.data;
}

/** A membership id from the path; a malformed one is simply not found. */
function membershipIdOf(req: Request, res: Response): string | null {
  const parsed = membershipIdSchema.safeParse(req.params['membershipId']);
  if (!parsed.success) {
    sendError(res, 404, 'NOT_FOUND', 'Member not found');
    return null;
  }
  return parsed.data;
}

/** Runs a handler and maps MemberError to its status; anything else goes to the error handler. */
function handle(fn: (req: Request, res: Response) => Promise<void>) {
  return async (req: Request, res: Response) => {
    try {
      await fn(req, res);
    } catch (err) {
      if (err instanceof MemberError) {
        sendError(res, STATUS[err.code], err.code, err.message);
        return;
      }
      throw err;
    }
  };
}

export function organizationsRouter({
  auth,
  db,
  emailSender,
  webOrigin,
}: OrganizationsRouterDeps): Router {
  const router = Router();
  const deps: MemberDeps = { db, auth, sender: emailSender, webOrigin };
  router.use(requireSession(auth));

  router.get('/', async (_req, res) => {
    const { user } = getSession(res);
    const body: OrganizationsResponse = { organizations: await listOrganizations(db, user.id) };
    res.json(body);
  });

  // Every route under /:organizationId gets the membership check, including ones added later.
  router.use('/:organizationId', requireMembership(db));

  router.get('/:organizationId', requirePermission('organization:view'), (_req, res) => {
    const { id, organization, role } = getMembership(res);
    const body: OrganizationResponse = {
      organization,
      role,
      membershipId: id,
      permissions: permissionsFor(role),
    };
    res.json(body);
  });

  router.get(
    '/:organizationId/members',
    requirePermission('members:view'),
    handle(async (_req, res) => {
      const body: MembersResponse = { members: await listMembers(db, actorOf(res)) };
      res.json(body);
    }),
  );

  router.post(
    '/:organizationId/members',
    handle(async (req, res) => {
      const input = parseBody(addMemberRequestSchema, req, res);
      if (!input) return;
      const actor = actorOf(res);
      const { member, emailSent } = await addMember(deps, actor, input);
      req.log.info(
        {
          event: 'membership.added',
          organizationId: actor.membership.organization.id,
          membershipId: member.membershipId,
          userId: member.userId,
          role: member.role,
          invited: member.status === 'invited',
          emailSent,
        },
        'Member added',
      );
      const body: MemberResponse = { member, emailSent };
      res.status(201).json(body);
    }),
  );

  router.patch(
    '/:organizationId/members/:membershipId',
    handle(async (req, res) => {
      const membershipId = membershipIdOf(req, res);
      if (!membershipId) return;
      const input = parseBody(changeMemberRoleRequestSchema, req, res);
      if (!input) return;
      const actor = actorOf(res);
      const member = await changeMemberRole(db, actor, membershipId, input.role);
      req.log.info(
        {
          event: 'membership.role_changed',
          organizationId: actor.membership.organization.id,
          membershipId,
          role: member.role,
        },
        'Member role changed',
      );
      const body: MemberResponse = { member };
      res.json(body);
    }),
  );

  router.delete(
    '/:organizationId/members/:membershipId',
    handle(async (req, res) => {
      const membershipId = membershipIdOf(req, res);
      if (!membershipId) return;
      const actor = actorOf(res);
      const { removedRole, left } = await removeMember(db, actor, membershipId);
      req.log.info(
        {
          event: left ? 'membership.left' : 'membership.removed',
          organizationId: actor.membership.organization.id,
          membershipId,
          role: removedRole,
        },
        left ? 'Member left' : 'Member removed',
      );
      res.status(204).end();
    }),
  );

  router.post(
    '/:organizationId/members/:membershipId/resend-invitation',
    handle(async (req, res) => {
      const membershipId = membershipIdOf(req, res);
      if (!membershipId) return;
      const actor = actorOf(res);
      const emailSent = await resendMemberInvitation(deps, actor, membershipId);
      req.log.info(
        {
          event: 'membership.invitation_resent',
          organizationId: actor.membership.organization.id,
          membershipId,
          emailSent,
        },
        'Member invitation resent',
      );
      res.json({ emailSent });
    }),
  );

  router.post(
    '/:organizationId/ownership',
    requirePermission('ownership:transfer'),
    handle(async (req, res) => {
      const input = parseBody(transferOwnershipRequestSchema, req, res);
      if (!input) return;
      const actor = actorOf(res);
      const { emailSent } = await transferOwnership(
        {
          db,
          sender: emailSender,
          webOrigin,
          // The error class only: provider messages can contain addresses.
          onEmailError: (err) =>
            req.log.warn(
              {
                event: 'organization.ownership_email_failed',
                errorName: err instanceof Error ? err.name : typeof err,
              },
              'Ownership email failed',
            ),
        },
        actor,
        input.membershipId,
        getSession(res).session.createdAt,
      );
      req.log.info(
        {
          event: 'organization.ownership_transferred',
          organizationId: actor.membership.organization.id,
          fromMembershipId: actor.membership.id,
          toMembershipId: input.membershipId,
          emailSent,
        },
        'Ownership transferred',
      );
      const body: TransferOwnershipResponse = { emailSent };
      res.json(body);
    }),
  );

  return router;
}
