import type { Auth } from '@agova/auth';
import type { PrismaClient } from '@agova/db';
import type { EmailSender } from '@agova/notifications';
import type { PaymentGatewayClient } from '@agova/payments';
import {
  addMemberRequestSchema,
  changeMemberRoleRequestSchema,
  membershipIdSchema,
  transferOwnershipRequestSchema,
  updateOrganizationProfileRequestSchema,
  type MemberResponse,
  type MembersResponse,
  type OrganizationProfileResponse,
  type OrganizationResponse,
  type OrganizationsResponse,
  type TransferOwnershipResponse,
} from '@agova/validation';
import { Router, type Request, type Response } from 'express';
import { getSession, requireSession } from '../auth/session';
import { bookingsRouter } from '../bookings/routes';
import type { BookingNotifier } from '../public/notify';
import { servicesRouter } from '../catalog/routes';
import { PHOTO_UPLOAD_RULE, servicePhotosRouter } from '../media/routes';
import { serviceVideoRouter } from '../media/video-routes';
import { FixedWindowLimiter } from '../public/rate-limit';
import type { ImageStorage } from '../media/storage';
import { departuresRouter } from '../departures/routes';
import { handle, parseBody, pathId } from '../http';
import { deliverEmails } from '../outbox/outbox';
import { getOrganizationProfile, updateOrganizationProfile } from './profile';
import type { SupportContact } from './emails';
import { gatewayRouter } from '../payments/routes';
import { reportsRouter } from '../reports/routes';
import { websiteRouter } from '../website/routes';
import type { DomainLookup } from '../domains/dns';
import { domainRouter } from '../domains/routes';
import {
  addMember,
  changeMemberRole,
  listMembers,
  removeMember,
  resendMemberInvitation,
  type Actor,
  type AdminChangeEmail,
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
  /** Signs guests' booking links (bookingLinkKey), for the return from a request's checkout. */
  linkKey: Buffer;
  /** Booking emails, sharing their limits with the public page (createBookingNotifier). */
  notifier: BookingNotifier;
  /** AGOVA's support contact for security emails (SUPPORT_CONTACT_*), when set. */
  support?: SupportContact;
  /** Where trip photos are kept (ADR-0018); null when uploads are off. */
  imageStorage: ImageStorage | null;
  /** Businesses' own domains (ADR-0017 decision 8); `targetIp` null turns them off. */
  domains: { lookup: DomainLookup; targetIp: string | null };
  /**
   * Online payments (ADR-0005): the provider client, the key from PAYMENT_KEYS_SECRET (null when
   * unset), and the public origin webhooks are registered at.
   */
  payments: {
    client: PaymentGatewayClient;
    keysKey: Buffer | null;
    webhookBaseUrl: string;
    liveKeysOnly: boolean;
  };
}

function actorOf(res: Response): Actor {
  const { user } = getSession(res);
  return { userId: user.id, name: user.name, email: user.email, membership: getMembership(res) };
}

/** A membership id from the path; a malformed one is simply not found. */
function membershipIdOf(req: Request, res: Response): string | null {
  return pathId(membershipIdSchema, 'membershipId', 'Member not found', req, res);
}

export function organizationsRouter({
  auth,
  db,
  emailSender,
  webOrigin,
  linkKey,
  notifier,
  support,
  payments,
  imageStorage,
  domains,
}: OrganizationsRouterDeps): Router {
  const router = Router();
  const deps: MemberDeps = {
    db,
    auth,
    sender: emailSender,
    webOrigin,
    ...(support ? { support } : {}),
  };

  /** After the answer: the admin's saved email, sent now and retried by the outbox (ADR-0012). */
  function sendAdminChangeEmail(req: Request, { emailIds, notEmailed }: AdminChangeEmail) {
    if (notEmailed) {
      req.log.warn(
        { event: 'membership.admin_not_notified', reason: 'email not verified' },
        'Admin change not emailed: address not verified',
      );
    }
    void deliverEmails({ db, sender: emailSender, log: req.log }, emailIds);
  }
  router.use(requireSession(auth));

  router.get('/', async (_req, res) => {
    const { user } = getSession(res);
    const body: OrganizationsResponse = { organizations: await listOrganizations(db, user.id) };
    res.json(body);
  });

  // Every route under /:organizationId gets the membership check, including ones added later.
  router.use('/:organizationId', requireMembership(db));

  // One upload limit per person across trip photos, videos and website pictures.
  const uploadLimiter = new FixedWindowLimiter(PHOTO_UPLOAD_RULE);
  router.use(
    '/:organizationId/services/:serviceId/photos',
    servicePhotosRouter({ db, storage: imageStorage, uploadLimiter }),
  );
  router.use(
    '/:organizationId/services/:serviceId/video',
    serviceVideoRouter({ db, storage: imageStorage, uploadLimiter }),
  );
  router.use('/:organizationId/services', servicesRouter({ db }));
  router.use('/:organizationId/departures', departuresRouter({ db }));
  router.use('/:organizationId/reports', reportsRouter({ db }));
  router.use(
    '/:organizationId/website',
    websiteRouter({ db, storage: imageStorage, uploadLimiter }),
  );
  router.use('/:organizationId/domain', domainRouter({ db, webOrigin, ...domains }));
  router.use(
    '/:organizationId/bookings',
    bookingsRouter({ db, payments, webOrigin, linkKey, notifier }),
  );
  router.use(
    '/:organizationId/payment-gateway',
    requirePermission('gateway:manage'),
    gatewayRouter({
      db,
      ...payments,
      sender: emailSender,
      webOrigin,
      ...(support ? { support } : {}),
    }),
  );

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

  // The business's public page settings (owner decision, 2026-12-08): every member sees them;
  // the owner and admins change them; only the owner changes the name.
  router.get(
    '/:organizationId/profile',
    requirePermission('organization:view'),
    handle(async (_req, res) => {
      const body: OrganizationProfileResponse = await getOrganizationProfile(db, actorOf(res));
      res.json(body);
    }),
  );

  router.put(
    '/:organizationId/profile',
    requirePermission('settings:manage'),
    handle(async (req, res) => {
      const input = parseBody(updateOrganizationProfileRequestSchema, req, res);
      if (!input) return;
      const actor = actorOf(res);
      const { changed, previousName, ...body } = await updateOrganizationProfile(db, actor, input);
      // Field names only, never their values; a rename logs both names (security review).
      req.log.info(
        {
          event: 'organization.profile_updated',
          organizationId: actor.membership.organization.id,
          changed,
          ...(previousName === null ? {} : { previousName, name: body.name }),
        },
        'Public page settings saved',
      );
      res.json(body satisfies OrganizationProfileResponse);
    }),
  );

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
      const { member, adminEmail } = await changeMemberRole(
        deps,
        actor,
        membershipId,
        input.role,
        getSession(res).session.createdAt,
      );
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
      sendAdminChangeEmail(req, adminEmail);
    }),
  );

  router.delete(
    '/:organizationId/members/:membershipId',
    handle(async (req, res) => {
      const membershipId = membershipIdOf(req, res);
      if (!membershipId) return;
      const actor = actorOf(res);
      const { removedRole, left, adminEmail } = await removeMember(
        deps,
        actor,
        membershipId,
        getSession(res).session.createdAt,
      );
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
      sendAdminChangeEmail(req, adminEmail);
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
          ...(support ? { support } : {}),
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
