import type { PrismaClient } from '@agova/db';
import {
  saveWebsiteDraftRequestSchema,
  websiteImageSlotSchema,
  type WebsiteImageSlot,
  type WebsiteResponse,
} from '@agova/validation';
import { Router, type Request, type Response } from 'express';
import { getSession } from '../auth/session';
import { sendError } from '../errors';
import { DomainError, handle, parseBody } from '../http';
import { PHOTO_UPLOAD_RULE, UPLOADS_OFF } from '../media/routes';
import type { ImageStorage } from '../media/storage';
import { readPhotoUpload } from '../media/upload';
import { getMembership, requirePermission } from '../organizations/membership';
import { FixedWindowLimiter } from '../public/rate-limit';
import {
  getWebsite,
  publishWebsite,
  removeDraftImage,
  requireWebsitePlanNow,
  saveWebsiteDraft,
  setDraftImage,
  unpublishWebsite,
} from './service';

export interface WebsiteRoutesOptions {
  db: PrismaClient;
  /** Null when uploads are off (IMAGE_STORAGE unset in production): the site has no pictures. */
  storage: ImageStorage | null;
  /** Shared with trip photo uploads, so the limit is per person across both. */
  uploadLimiter?: FixedWindowLimiter;
}

/**
 * Website routes (ADR-0017), mounted at /api/v1/organizations/:organizationId/website after the
 * session and membership checks. Every member reads; the owner and admins change it, its text and
 * its pictures (ADR-0018 decision 8).
 */
export function websiteRouter({
  db,
  storage,
  uploadLimiter = new FixedWindowLimiter(PHOTO_UPLOAD_RULE),
}: WebsiteRoutesOptions): Router {
  const router = Router({ mergeParams: true });

  const organizationOf = (res: Response) => {
    const { id, name, slug, plan } = getMembership(res).organization;
    return { id, name, slug, plan };
  };
  const slotOf = (req: Request, res: Response): WebsiteImageSlot | null => {
    const parsed = websiteImageSlotSchema.safeParse(req.params.slot);
    if (parsed.success) return parsed.data;
    sendError(res, 404, 'NOT_FOUND', 'Picture not found');
    return null;
  };
  const requireStorage = (): ImageStorage => {
    if (!storage) throw new DomainError('UNAVAILABLE', UPLOADS_OFF);
    return storage;
  };

  router.get(
    '/',
    requirePermission('organization:view'),
    handle(async (_req, res) => {
      const body: WebsiteResponse = await getWebsite(db, storage, organizationOf(res));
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
      const body: WebsiteResponse = await saveWebsiteDraft(db, storage, organization, input);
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
      const body: WebsiteResponse = await publishWebsite(db, storage, organization, req.log);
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
      const body: WebsiteResponse = await unpublishWebsite(db, storage, organization);
      req.log.info(
        { event: 'website.unpublished', organizationId: organization.id },
        'Website unpublished',
      );
      res.json(body);
    }),
  );

  router.put(
    '/images/:slot',
    requirePermission('settings:manage'),
    handle(async (req, res) => {
      const slot = slotOf(req, res);
      if (!slot) return;
      const store = requireStorage();
      const organization = organizationOf(res);
      const { user } = getSession(res);
      const retryAfter = uploadLimiter.hit(user.id);
      if (retryAfter !== null) {
        res.setHeader('retry-after', String(retryAfter));
        throw new DomainError('RATE_LIMITED', 'Too many uploads. Try again in a few minutes.');
      }
      // The cheap refusal comes before the body is read; it is checked again under the lock.
      requireWebsitePlanNow(organization);
      const upload = await readPhotoUpload(req);
      const body: WebsiteResponse = await setDraftImage(
        db,
        store,
        organization,
        { slot, uploadedById: user.id, log: req.log },
        upload,
      );
      req.log.info(
        { event: 'website.image_set', organizationId: organization.id, slot },
        'Website picture set',
      );
      res.json(body);
    }),
  );

  router.delete(
    '/images/:slot',
    requirePermission('settings:manage'),
    handle(async (req, res) => {
      const slot = slotOf(req, res);
      if (!slot) return;
      const store = requireStorage();
      const organization = organizationOf(res);
      const body: WebsiteResponse = await removeDraftImage(db, store, organization, {
        slot,
        log: req.log,
      });
      req.log.info(
        { event: 'website.image_removed', organizationId: organization.id, slot },
        'Website picture removed',
      );
      res.json(body);
    }),
  );

  return router;
}
