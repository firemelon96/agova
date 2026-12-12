import type { PrismaClient } from '@agova/db';
import { saveWebsiteDraftRequestSchema, type WebsiteResponse } from '@agova/validation';
import { Router, type Response } from 'express';
import { handle, parseBody } from '../http';
import { getMembership, requirePermission } from '../organizations/membership';
import { getWebsite, publishWebsite, saveWebsiteDraft, unpublishWebsite } from './service';

/**
 * Website routes (ADR-0017), mounted at /api/v1/organizations/:organizationId/website after the
 * session and membership checks. Every member reads; the owner and admins change it.
 */
export function websiteRouter({ db }: { db: PrismaClient }): Router {
  const router = Router({ mergeParams: true });

  const organizationOf = (res: Response) => {
    const { id, name, slug, plan } = getMembership(res).organization;
    return { id, name, slug, plan };
  };

  router.get(
    '/',
    requirePermission('organization:view'),
    handle(async (_req, res) => {
      const body: WebsiteResponse = await getWebsite(db, organizationOf(res));
      res.json(body);
    }),
  );

  router.put(
    '/draft',
    requirePermission('settings:manage'),
    handle(async (req, res) => {
      const input = parseBody(saveWebsiteDraftRequestSchema, req, res);
      if (!input) return;
      const organization = organizationOf(res);
      const body: WebsiteResponse = await saveWebsiteDraft(db, organization, input);
      req.log.info(
        { event: 'website.draft_saved', organizationId: organization.id },
        'Website draft saved',
      );
      res.json(body);
    }),
  );

  router.post(
    '/publish',
    requirePermission('settings:manage'),
    handle(async (req, res) => {
      const organization = organizationOf(res);
      const body: WebsiteResponse = await publishWebsite(db, organization);
      req.log.info(
        { event: 'website.published', organizationId: organization.id },
        'Website published',
      );
      res.json(body);
    }),
  );

  router.post(
    '/unpublish',
    requirePermission('settings:manage'),
    handle(async (req, res) => {
      const organization = organizationOf(res);
      const body: WebsiteResponse = await unpublishWebsite(db, organization);
      req.log.info(
        { event: 'website.unpublished', organizationId: organization.id },
        'Website unpublished',
      );
      res.json(body);
    }),
  );

  return router;
}
