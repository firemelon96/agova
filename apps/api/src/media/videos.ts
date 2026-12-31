import type { PrismaClient } from '@agova/db';
import { VIDEO_HEIGHT, VIDEO_WIDTH, type ServiceVideo } from '@agova/validation';
import type { Tx } from '../bookings/bookings';
import { DomainError } from '../http';
import { checkVideo } from './mp4';
import { discardImage, requireService, storeImage, toImage, UNUSED_IMAGE_GRACE_MS } from './photos';
import { newVideoKey, type ImageStorage } from './storage';

// A trip's highlight video (ADR-0018 decision 9): one at most, with the still picture shown before
// it plays. As with photos, every function takes the organization from the verified membership and
// finds the service by id AND organization; the database refuses a mix too.

export const NO_VIDEO = 'This trip has no video.';
export const POSTER_WRONG_SHAPE = 'The picture must be a frame of the video.';

interface Stored {
  id: string;
  key: string;
}
interface Log {
  warn: (fields: object, message: string) => void;
}

/** One trip's video changes at a time: two uploads never both replace the same video. */
async function lockVideo(tx: Tx, serviceId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`service-video:${serviceId}`}, 0))`;
}

/** What a client sees of a trip's video, to read with a trip or on its own. */
export const videoSelect = {
  video: { select: { id: true, key: true, durationMs: true, bytes: true } },
  poster: { select: { id: true, key: true, width: true, height: true } },
} as const;

export function toVideo(
  storage: ImageStorage,
  row: {
    video: { id: string; key: string; durationMs: number; bytes: number };
    poster: { id: string; key: string; width: number; height: number };
  },
): ServiceVideo {
  return {
    id: row.video.id,
    url: storage.url(row.video.key),
    durationMs: row.video.durationMs,
    bytes: row.video.bytes,
    poster: toImage(storage, row.poster),
  };
}

function videoRow(db: Tx, organizationId: string, serviceId: string) {
  return db.serviceVideo.findFirst({
    where: { organizationId, serviceId },
    select: { id: true, ...videoSelect },
  });
}

export async function getServiceVideo(
  db: PrismaClient,
  storage: ImageStorage,
  organizationId: string,
  serviceId: string,
): Promise<ServiceVideo | null> {
  await requireService(db, organizationId, serviceId);
  const row = await videoRow(db, organizationId, serviceId);
  return row && toVideo(storage, row);
}

/** The saved video's own bytes, for choosing another frame in the dashboard. */
export async function readServiceVideo(
  db: PrismaClient,
  storage: ImageStorage,
  organizationId: string,
  serviceId: string,
): Promise<Uint8Array> {
  await requireService(db, organizationId, serviceId);
  const row = await videoRow(db, organizationId, serviceId);
  const bytes = row && (await storage.get(row.video.key));
  if (!bytes) throw new DomainError('NOT_FOUND', NO_VIDEO);
  return bytes;
}

/** Stores the still picture like any photo, once it is seen to have the video's shape. */
async function storePoster(
  db: PrismaClient,
  storage: ImageStorage,
  context: { organizationId: string; uploadedById: string },
  poster: Uint8Array,
): Promise<Stored> {
  const image = await storeImage(db, storage, context, poster);
  const { width, height } = await db.image.findUniqueOrThrow({
    where: { id: image.id },
    select: { width: true, height: true },
  });
  if (width !== VIDEO_WIDTH || height !== VIDEO_HEIGHT) {
    await discardImage(db, storage, image).catch(() => undefined);
    throw new DomainError('BAD_REQUEST', POSTER_WRONG_SHAPE);
  }
  return image;
}

/** Deletes a video's object, then its row; the row stays, for the sweep, if storage fails. */
async function discardVideo(db: PrismaClient, storage: ImageStorage, video: Stored) {
  const inUse = await db.serviceVideo.count({ where: { videoId: video.id } });
  if (inUse > 0) throw new Error('Video still in use');
  await storage.delete(video.key);
  await db.video.deleteMany({ where: { id: video.id } });
}

/** After the change: what the trip no longer uses is deleted now, or by the sweep. */
async function discardReplaced(
  db: PrismaClient,
  storage: ImageStorage,
  organizationId: string,
  replaced: { video?: Stored; poster: Stored } | null,
  log: Log,
): Promise<void> {
  if (!replaced) return;
  const work = [discardImage(db, storage, replaced.poster)];
  if (replaced.video) work.push(discardVideo(db, storage, replaced.video));
  for (const result of await Promise.allSettled(work)) {
    if (result.status === 'rejected') {
      const err: unknown = result.reason;
      log.warn(
        { event: 'video.delete_deferred', organizationId, err },
        'Video or its picture left for the sweep',
      );
    }
  }
}

/**
 * Saves a trip's video and its still picture, in place of any it had: checks both, stores both,
 * then swaps them in under the trip's lock. If a step fails, what was stored is removed again, or
 * left unattached for the sweep; the trip keeps the video it had.
 */
export async function saveServiceVideo(
  db: PrismaClient,
  storage: ImageStorage,
  context: { organizationId: string; serviceId: string; uploadedById: string },
  upload: { video: Uint8Array; poster: Uint8Array },
  log: Log,
): Promise<ServiceVideo | null> {
  const { organizationId, serviceId, uploadedById } = context;
  await requireService(db, organizationId, serviceId);
  const { durationMs } = checkVideo(upload.video);
  const owner = { organizationId, uploadedById };
  const poster = await storePoster(db, storage, owner, upload.poster);
  let video: Stored | null = null;
  let replaced;
  try {
    const row = await db.video.create({
      data: { ...owner, key: newVideoKey(), durationMs, bytes: upload.video.byteLength },
      select: { id: true, key: true },
    });
    video = row;
    await storage.put(row.key, upload.video, 'video/mp4');
    replaced = await db.$transaction(async (tx) => {
      await lockVideo(tx, serviceId);
      await requireService(tx, organizationId, serviceId);
      const before = await videoRow(tx, organizationId, serviceId);
      const uses = { videoId: row.id, posterId: poster.id };
      if (before) await tx.serviceVideo.update({ where: { id: before.id }, data: uses });
      else await tx.serviceVideo.create({ data: { organizationId, serviceId, ...uses } });
      return before;
    });
  } catch (err) {
    await discardImage(db, storage, poster).catch(() => undefined);
    if (video) await discardVideo(db, storage, video).catch(() => undefined);
    throw err;
  }
  await discardReplaced(db, storage, organizationId, replaced, log);
  return getServiceVideo(db, storage, organizationId, serviceId);
}

/**
 * Another frame as the still picture of the video `videoId`. Refused if the trip's video was
 * replaced or removed meanwhile: the frame would be of another video.
 */
export async function changeVideoPoster(
  db: PrismaClient,
  storage: ImageStorage,
  context: { organizationId: string; serviceId: string; uploadedById: string; videoId: string },
  upload: Uint8Array,
  log: Log,
): Promise<ServiceVideo | null> {
  const { organizationId, serviceId, uploadedById, videoId } = context;
  const poster = await storePoster(db, storage, { organizationId, uploadedById }, upload);
  let replaced: Stored;
  try {
    replaced = await db.$transaction(async (tx) => {
      await lockVideo(tx, serviceId);
      const before = await videoRow(tx, organizationId, serviceId);
      if (before?.video.id !== videoId) throw new DomainError('NOT_FOUND', NO_VIDEO);
      await tx.serviceVideo.update({ where: { id: before.id }, data: { posterId: poster.id } });
      return before.poster;
    });
  } catch (err) {
    await discardImage(db, storage, poster).catch(() => undefined);
    throw err;
  }
  await discardReplaced(db, storage, organizationId, { poster: replaced }, log);
  return getServiceVideo(db, storage, organizationId, serviceId);
}

/** Refuses, before a picture is read, a video that is not this trip's. */
export async function requireVideo(
  db: PrismaClient,
  organizationId: string,
  serviceId: string,
  videoId: string,
): Promise<void> {
  await requireService(db, organizationId, serviceId);
  const row = await videoRow(db, organizationId, serviceId);
  if (row?.video.id !== videoId) throw new DomainError('NOT_FOUND', NO_VIDEO);
}

/** Removes a trip's video and its picture. A trip without one is already as asked. */
export async function removeServiceVideo(
  db: PrismaClient,
  storage: ImageStorage,
  organizationId: string,
  serviceId: string,
  log: Log,
): Promise<void> {
  const removed = await db.$transaction(async (tx) => {
    await lockVideo(tx, serviceId);
    await requireService(tx, organizationId, serviceId);
    const row = await videoRow(tx, organizationId, serviceId);
    if (row) await tx.serviceVideo.delete({ where: { id: row.id } });
    return row;
  });
  await discardReplaced(db, storage, organizationId, removed, log);
}

/** As sweepUnusedImages: videos no trip has used for longer than the grace period. */
export async function sweepUnusedVideos(
  db: PrismaClient,
  storage: ImageStorage,
  now: Date = new Date(),
  batch = 100,
): Promise<{ deleted: number; failed: number }> {
  const stale = await db.video.findMany({
    where: {
      serviceVideo: null,
      createdAt: { lt: new Date(now.getTime() - UNUSED_IMAGE_GRACE_MS) },
    },
    orderBy: { createdAt: 'asc' },
    take: batch,
    select: { id: true, key: true },
  });
  const report = { deleted: 0, failed: 0 };
  for (const video of stale) {
    try {
      await discardVideo(db, storage, video);
      report.deleted += 1;
    } catch {
      report.failed += 1;
    }
  }
  return report;
}
