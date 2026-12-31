import {
  serviceIdSchema,
  serviceVideoSchema,
  type ServiceVideo,
  type ServiceVideoResponse,
} from '@agova/validation';
import { Router, type Request, type RequestHandler, type Response } from 'express';
import { getSession } from '../auth/session';
import { DomainError, handle, pathId } from '../http';
import { getMembership, requirePermission } from '../organizations/membership';
import { FixedWindowLimiter } from '../public/rate-limit';
import { requireService } from './photos';
import { PHOTO_UPLOAD_RULE, type PhotoRoutesOptions } from './routes';
import type { ImageStorage } from './storage';
import { readPosterUpload, readVideoUpload } from './upload';
import {
  changeVideoPoster,
  getServiceVideo,
  NO_VIDEO,
  readServiceVideo,
  removeServiceVideo,
  requireVideo,
  saveServiceVideo,
} from './videos';

export const VIDEOS_OFF = 'Video uploads are not set up yet.';
export const NEEDS_WEBSITE_PLAN_FOR_VIDEO =
  'A highlight video comes with the Website plan. Ask the Kumpas team to move you.';

/**
 * Videos held in memory at once, coming in or going out, across everyone: each takes up to 20 MB
 * while it is handled, and the API has 512 MB for all its work.
 */
const TRANSFERS_AT_ONCE = 4;
export const VIDEOS_BUSY = 'Videos are busy right now. Try again in a minute.';

/** Takes one of `places` until the answer has gone or the sender has left; none free, 503. */
export function limitTransfers(places: number): RequestHandler {
  let taken = 0;
  return (_req, res, next) => {
    if (taken >= places) {
      next(new DomainError('UNAVAILABLE', VIDEOS_BUSY));
      return;
    }
    taken += 1;
    res.once('close', () => {
      taken -= 1;
    });
    next();
  };
}

/**
 * A trip's highlight video (ADR-0018 decision 9), mounted at .../services/:serviceId/video after
 * the session and membership checks. Every member may see it; changes need `services:manage`, and
 * all but removing need the Website plan.
 */
export function serviceVideoRouter({
  db,
  storage,
  uploadLimiter = new FixedWindowLimiter(PHOTO_UPLOAD_RULE),
}: PhotoRoutesOptions): Router {
  const router = Router({ mergeParams: true });
  const transfer = limitTransfers(TRANSFERS_AT_ONCE);
  const orgId = (res: Response) => getMembership(res).organization.id;
  const serviceIdOf = (req: Request, res: Response) =>
    pathId(serviceIdSchema, 'serviceId', 'Service not found', req, res);
  const send = (res: Response, video: ServiceVideo | null, status = 200) => {
    const body: ServiceVideoResponse = { video };
    res.status(status).json(body);
  };
  const requireStorage = (): ImageStorage => {
    if (!storage) throw new DomainError('UNAVAILABLE', VIDEOS_OFF);
    return storage;
  };
  /** The refusals that need no body, before one is read: plan, storage, then the rate. */
  const startUpload = (res: Response): { store: ImageStorage; userId: string } => {
    if (getMembership(res).organization.plan !== 'WEBSITE') {
      throw new DomainError('FORBIDDEN', NEEDS_WEBSITE_PLAN_FOR_VIDEO);
    }
    const store = requireStorage();
    const { user } = getSession(res);
    const retryAfter = uploadLimiter.hit(user.id);
    if (retryAfter !== null) {
      res.setHeader('retry-after', String(retryAfter));
      throw new DomainError('RATE_LIMITED', 'Too many uploads. Try again in a few minutes.');
    }
    return { store, userId: user.id };
  };

  router.get(
    '/',
    requirePermission('organization:view'),
    handle(async (req, res) => {
      const serviceId = serviceIdOf(req, res);
      if (!serviceId) return;
      send(res, storage ? await getServiceVideo(db, storage, orgId(res), serviceId) : null);
    }),
  );

  // From this origin, so the dashboard may read frames out of it: a browser does not let a page
  // copy pictures from another origin's video.
  router.get(
    '/file',
    requirePermission('services:manage'),
    transfer,
    handle(async (req, res) => {
      const serviceId = serviceIdOf(req, res);
      if (!serviceId) return;
      const bytes = await readServiceVideo(db, requireStorage(), orgId(res), serviceId);
      res
        .status(200)
        .type('video/mp4')
        .setHeader('cache-control', 'private, no-store')
        .send(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
    }),
  );

  router.post(
    '/',
    requirePermission('services:manage'),
    transfer,
    handle(async (req, res) => {
      const serviceId = serviceIdOf(req, res);
      if (!serviceId) return;
      const { store, userId } = startUpload(res);
      await requireService(db, orgId(res), serviceId);
      const upload = await readVideoUpload(req);
      const context = { organizationId: orgId(res), serviceId, uploadedById: userId };
      const video = await saveServiceVideo(db, store, context, upload, req.log);
      req.log.info(
        { event: 'service.video_saved', organizationId: orgId(res), serviceId },
        'Trip video saved',
      );
      send(res, video, 201);
    }),
  );

  router.put(
    '/:videoId/poster',
    requirePermission('services:manage'),
    transfer,
    handle(async (req, res) => {
      const serviceId = serviceIdOf(req, res);
      if (!serviceId) return;
      const videoId = pathId(serviceVideoSchema.shape.id, 'videoId', NO_VIDEO, req, res);
      if (!videoId) return;
      const { store, userId } = startUpload(res);
      await requireVideo(db, orgId(res), serviceId, videoId);
      const poster = await readPosterUpload(req);
      const context = { organizationId: orgId(res), serviceId, uploadedById: userId, videoId };
      send(res, await changeVideoPoster(db, store, context, poster, req.log));
    }),
  );

  router.delete(
    '/',
    requirePermission('services:manage'),
    handle(async (req, res) => {
      const serviceId = serviceIdOf(req, res);
      if (!serviceId) return;
      await removeServiceVideo(db, requireStorage(), orgId(res), serviceId, req.log);
      req.log.info(
        { event: 'service.video_removed', organizationId: orgId(res), serviceId },
        'Trip video removed',
      );
      send(res, null);
    }),
  );

  return router;
}
