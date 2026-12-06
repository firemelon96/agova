import type { PrismaClient } from '@agova/db';
import { organizationIdSchema } from '@agova/validation';
import type { RequestHandler, Response } from 'express';
import { getSession } from '../auth/session';
import { sendError } from '../errors';
import { can, type OrganizationAction } from './permissions';
import { findMembership, type MembershipWithOrganization } from './service';

interface MembershipLocals {
  membership?: MembershipWithOrganization;
}

/**
 * Loads the signed-in user's membership in the organization named by the `:organizationId` route
 * parameter (SAD §10.2). The organizations router mounts it once for every `/:organizationId`
 * path, so a new route under it cannot forget the check. Mount after requireSession.
 *
 * Not a member, an unknown organization, or a malformed id: 404, so nobody can probe which
 * organizations exist.
 *
 * Handlers must scope every query by `getMembership(res).organization.id`, never by
 * `req.params` or the request body, and look up child records by id AND organization id.
 */
export function requireMembership(db: PrismaClient): RequestHandler {
  return async (req, res, next) => {
    const { user } = getSession(res);
    const parsed = organizationIdSchema.safeParse(req.params['organizationId']);
    const membership = parsed.success ? await findMembership(db, parsed.data, user.id) : null;
    if (!membership) {
      sendError(res, 404, 'NOT_FOUND', 'Organization not found');
      return;
    }
    (res.locals as MembershipLocals).membership = membership;
    next();
  };
}

/** Refuses members whose role lacks `action` (ADR-0012) with 403 FORBIDDEN. Mount after requireMembership. */
export function requirePermission(action: OrganizationAction): RequestHandler {
  return (_req, res, next) => {
    if (!can(getMembership(res).role, action)) {
      sendError(res, 403, 'FORBIDDEN', 'Your role does not allow this');
      return;
    }
    next();
  };
}

/** The membership set by requireMembership. Only call this in handlers mounted after it. */
export function getMembership(res: Response): MembershipWithOrganization {
  const { membership } = res.locals as MembershipLocals;
  if (!membership) {
    throw new Error('getMembership called without requireMembership');
  }
  return membership;
}
