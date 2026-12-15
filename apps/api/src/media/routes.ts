import type { PrismaClient } from '@agova/db';
import {
  imageIdSchema,
  reorderServicePhotosSchema,
  serviceIdSchema,
  type ServicePhotosResponse,
  type StoredImage,
} from '@agova/validation';
import { Router, type Request, type Response } from 'express';
import { getSession } from '../auth/session';
import { DomainError, handle, parseBody, pathId } from '../http';
import { getMembership, requirePermission } from '../organizations/membership';
import { FixedWindowLimiter, type RateLimitRule } from '../public/rate-limit';
import {
  addServicePhoto,
  listServicePhotos,
  removeServicePhoto,
  requireRoomForPhoto,
  reorderServicePhotos,
} from './photos';
import type { ImageStorage } from './storage';
import { readPhotoUpload } from './upload';

/** Uploads per person: plenty for filling a trip, not for flooding storage or the decoder. */
export const PHOTO_UPLOAD_RULE: RateLimitRule = { max: 60, windowMs: 10 * 60 * 1000 };

export const UPLOADS_OFF = 'Photo uploads are not set up yet.';
export const NEEDS_WEBSITE_PLAN_FOR_PHOTOS =
  'Trip photos come with the Website plan. Ask the Kumpas team to move you.';

export interface PhotoRoutesOptions {
  db: PrismaClient;
  /** Null when photo uploads are off (IMAGE_STORAGE unset in production). */
  storage: ImageStorage | null;
  uploadLimiter?: FixedWindowLimiter;
}

/**
 * A trip's photos (ADR-0018), mounted at .../services/:serviceId/photos after the session and
 * membership checks. Every member may see them; changes need `services:manage`.
 */
export function servicePhotosRouter({
  db,
  storage,
  uploadLimiter = new FixedWindowLimiter(PHOTO_UPLOAD_RULE),
}: PhotoRoutesOptions): Router {
  const router = Router({ mergeParams: true });
  const orgId = (res: Response) => getMembership(res).organization.id;
  const serviceIdOf = (req: Request, res: Response) =>
    pathId(serviceIdSchema, 'serviceId', 'Service not found', req, res);
  const send = (res: Response, photos: StoredImage[], status = 200) => {
    const body: ServicePhotosResponse = { photos };
    res.status(status).json(body);
  };
  // Off the Website plan photos are not shown, so none are added or reordered; removing one is
  // allowed on any plan (ADR-0017, amended 2026-12-15).
  const requireWebsitePlan = (res: Response) => {
    if (getMembership(res).organization.plan !== 'WEBSITE') {
      throw new DomainError('FORBIDDEN', NEEDS_WEBSITE_PLAN_FOR_PHOTOS);
    }
  };
  const requireStorage = (): ImageStorage => {
    if (!storage) throw new DomainError('UNAVAILABLE', UPLOADS_OFF);
    return storage;
  };

  router.get(
    '/',
    requirePermission('organization:view'),
    handle(async (req, res) => {
      const serviceId = serviceIdOf(req, res);
      if (!serviceId) return;
      // Without storage there is nowhere to show photos from: none yet.
      send(res, storage ? await listServicePhotos(db, storage, orgId(res), serviceId) : []);
    }),
  );

  router.post(
    '/',
    requirePermission('services:manage'),
    handle(async (req, res) => {
      const serviceId = serviceIdOf(req, res);
      if (!serviceId) return;
      requireWebsitePlan(res);
      const store = requireStorage();
      const { user } = getSession(res);
      const retryAfter = uploadLimiter.hit(user.id);
      if (retryAfter !== null) {
        res.setHeader('retry-after', String(retryAfter));
        throw new DomainError('RATE_LIMITED', 'Too many uploads. Try again in a few minutes.');
      }
      // The cheap refusals come before the body is read.
      await requireRoomForPhoto(db, orgId(res), serviceId);
      const upload = await readPhotoUpload(req);
      const photos = await addServicePhoto(
        db,
        store,
        { organizationId: orgId(res), serviceId, uploadedById: user.id },
        upload,
      );
      req.log.info(
        { event: 'service.photo_added', organizationId: orgId(res), serviceId },
        'Trip photo added',
      );
      send(res, photos, 201);
    }),
  );

  router.put(
    '/',
    requirePermission('services:manage'),
    handle(async (req, res) => {
      const serviceId = serviceIdOf(req, res);
      if (!serviceId) return;
      requireWebsitePlan(res);
      const store = requireStorage();
      const input = parseBody(reorderServicePhotosSchema, req, res);
      if (!input) return;
      send(res, await reorderServicePhotos(db, store, orgId(res), serviceId, input.imageIds));
    }),
  );

  router.delete(
    '/:imageId',
    requirePermission('services:manage'),
    handle(async (req, res) => {
      const serviceId = serviceIdOf(req, res);
      if (!serviceId) return;
      const imageId = pathId(imageIdSchema, 'imageId', 'Photo not found', req, res);
      if (!imageId) return;
      const store = requireStorage();
      const photos = await removeServicePhoto(db, store, orgId(res), serviceId, imageId, req.log);
      req.log.info(
        { event: 'service.photo_removed', organizationId: orgId(res), serviceId, imageId },
        'Trip photo removed',
      );
      send(res, photos);
    }),
  );

  return router;
}
