import type { Auth } from '@agova/auth';
import type { PrismaClient } from '@agova/db';
import type { OrganizationResponse, OrganizationsResponse } from '@agova/validation';
import { Router } from 'express';
import { getSession, requireSession } from '../auth/session';
import { getMembership, requireMembership, requirePermission } from './membership';
import { listOrganizations } from './service';

export function organizationsRouter(auth: Auth, db: PrismaClient): Router {
  const router = Router();
  router.use(requireSession(auth));

  router.get('/', async (_req, res) => {
    const { user } = getSession(res);
    const body: OrganizationsResponse = { organizations: await listOrganizations(db, user.id) };
    res.json(body);
  });

  // Every route under /:organizationId gets the membership check, including ones added later.
  router.use('/:organizationId', requireMembership(db));

  router.get('/:organizationId', requirePermission('organization:view'), (_req, res) => {
    const { organization, role } = getMembership(res);
    const body: OrganizationResponse = { organization, role };
    res.json(body);
  });

  return router;
}
