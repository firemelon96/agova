import type { PrismaClient } from '@agova/db';
import { SERVICE_PHOTOS_MAX, type StoredImage } from '@agova/validation';
import type { Tx } from '../bookings/bookings';
import { DomainError } from '../http';
import { cleanImage } from './images';
import { newImageKey, type ImageStorage } from './storage';

// A trip's photos (ADR-0018). Every function takes the organization from the verified membership
// and finds the service and its images by id AND organization, so one business never reaches
// another's. The database refuses it too (composite foreign keys, ADR-0018).

const SERVICE_NOT_FOUND = 'Service not found';
const PHOTO_NOT_FOUND = 'Photo not found';
export const TOO_MANY_PHOTOS = `A trip can have at most ${SERVICE_PHOTOS_MAX} photos. Remove one to add another.`;
export const PHOTOS_CHANGED = 'The photos changed while you were editing. Reload and try again.';

/** An image row joined from its trip photo, in the shape a client sees. */
export function toImage(
  storage: ImageStorage,
  image: { id: string; key: string; width: number; height: number },
): StoredImage {
  return { id: image.id, url: storage.url(image.key), width: image.width, height: image.height };
}

async function requireService(db: Tx, organizationId: string, id: string) {
  const service = await db.service.findFirst({
    where: { id, organizationId },
    select: { id: true },
  });
  if (!service) throw new DomainError('NOT_FOUND', SERVICE_NOT_FOUND);
}

/** One trip's photo changes at a time: count, add, remove and reorder never interleave. */
async function lockPhotos(tx: Tx, serviceId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`service-photos:${serviceId}`}, 0))`;
}

async function photoRows(db: Tx, organizationId: string, serviceId: string) {
  return db.servicePhoto.findMany({
    where: { organizationId, serviceId },
    orderBy: { position: 'asc' },
    select: { image: { select: { id: true, key: true, width: true, height: true } } },
  });
}

/** Writes the trip's photos in this order, positions 0 onward. Run under lockPhotos. */
async function writeOrder(
  tx: Tx,
  organizationId: string,
  serviceId: string,
  imageIds: readonly string[],
): Promise<void> {
  // Rewritten whole: shifting positions one by one would trip the unique (service, position).
  await tx.servicePhoto.deleteMany({ where: { organizationId, serviceId } });
  if (imageIds.length > 0) {
    await tx.servicePhoto.createMany({
      data: imageIds.map((imageId, position) => ({
        organizationId,
        serviceId,
        imageId,
        position,
      })),
    });
  }
}

export async function listServicePhotos(
  db: PrismaClient,
  storage: ImageStorage,
  organizationId: string,
  serviceId: string,
): Promise<StoredImage[]> {
  await requireService(db, organizationId, serviceId);
  return (await photoRows(db, organizationId, serviceId)).map((row) => toImage(storage, row.image));
}

/**
 * Adds an uploaded photo at the end of the trip's photos (ADR-0018 decisions 2 to 5):
 *
 * 1. checks the service, and refuses at once if the trip is full;
 * 2. makes the clean copy, which refuses anything not a JPEG, PNG or WebP photo;
 * 3. records the image, then stores its object (on failure, the record is removed);
 * 4. attaches it under the trip's lock, counting again, so two uploads cannot both take the
 *    tenth place.
 *
 * If step 4 refuses, the image is removed again; if that removal fails, the image is left
 * unattached and the sweep deletes it (sweepUnusedImages).
 */
export async function addServicePhoto(
  db: PrismaClient,
  storage: ImageStorage,
  context: { organizationId: string; serviceId: string; uploadedById: string },
  upload: Uint8Array,
): Promise<StoredImage[]> {
  const { organizationId, serviceId, uploadedById } = context;
  await requireRoomForPhoto(db, organizationId, serviceId);

  const image = await storeImage(db, storage, { organizationId, uploadedById }, upload);

  try {
    await db.$transaction(async (tx) => {
      await lockPhotos(tx, serviceId);
      await requireService(tx, organizationId, serviceId);
      const position = await tx.servicePhoto.count({ where: { organizationId, serviceId } });
      if (position >= SERVICE_PHOTOS_MAX) throw new DomainError('CONFLICT', TOO_MANY_PHOTOS);
      await tx.servicePhoto.create({
        data: { organizationId, serviceId, imageId: image.id, position },
      });
    });
  } catch (err) {
    await discardImage(db, storage, image).catch(() => undefined);
    throw err;
  }
  return listServicePhotos(db, storage, organizationId, serviceId);
}

/**
 * Makes the clean copy of an upload, which refuses anything not a JPEG, PNG or WebP photo,
 * records it and stores its object (ADR-0018 decisions 2 to 5). If storing fails, the record is
 * removed again. The image is attached to nothing yet: the caller attaches it, and discards it if
 * that fails; anything left unattached, the sweep deletes.
 */
export async function storeImage(
  db: PrismaClient,
  storage: ImageStorage,
  context: { organizationId: string; uploadedById: string },
  upload: Uint8Array,
): Promise<{ id: string; key: string }> {
  const clean = await cleanImage(upload);
  const image = await db.image.create({
    data: {
      ...context,
      key: newImageKey(),
      width: clean.width,
      height: clean.height,
      bytes: clean.body.byteLength,
    },
    select: { id: true, key: true },
  });
  try {
    await storage.put(image.key, clean.body, 'image/webp');
  } catch (err) {
    await db.image.delete({ where: { id: image.id } }).catch(() => undefined);
    throw err;
  }
  return image;
}

export const IMAGE_IN_USE = 'Image still in use';

/**
 * Deletes an image's object, then its row; the row stays, for the sweep, if storage fails. An
 * image a trip or either copy of the website still uses is refused, loudly, and kept: callers
 * detach first, so this only stops a mistake from taking a live picture down.
 */
export async function discardImage(
  db: PrismaClient,
  storage: ImageStorage,
  image: { id: string; key: string },
): Promise<void> {
  const inUse = await db.image.count({
    where: { id: image.id, OR: [{ servicePhoto: { isNot: null } }, { siteImages: { some: {} } }] },
  });
  if (inUse > 0) throw new Error(IMAGE_IN_USE);
  await storage.delete(image.key);
  await db.image.deleteMany({ where: { id: image.id } });
}

/**
 * Removes a photo from its trip and deletes it (ADR-0018 decision 6). The trip's other photos
 * close the gap. The image is detached first, so if storage refuses the delete, the sweep
 * finishes it later; the answer is the same either way.
 */
export async function removeServicePhoto(
  db: PrismaClient,
  storage: ImageStorage,
  organizationId: string,
  serviceId: string,
  imageId: string,
  log: { warn: (fields: object, message: string) => void },
): Promise<StoredImage[]> {
  const removed = await db.$transaction(async (tx) => {
    await lockPhotos(tx, serviceId);
    await requireService(tx, organizationId, serviceId);
    const rows = await photoRows(tx, organizationId, serviceId);
    const target = rows.find((row) => row.image.id === imageId);
    if (!target) throw new DomainError('NOT_FOUND', PHOTO_NOT_FOUND);
    await writeOrder(
      tx,
      organizationId,
      serviceId,
      rows.filter((row) => row !== target).map((row) => row.image.id),
    );
    return target.image;
  });
  try {
    await discardImage(db, storage, removed);
  } catch (err) {
    log.warn(
      { event: 'image.delete_deferred', organizationId, imageId: removed.id, err },
      'Image left for the sweep',
    );
  }
  return listServicePhotos(db, storage, organizationId, serviceId);
}

/**
 * Puts the trip's photos in a new order. The list must be the trip's photos exactly, each once:
 * reordering neither adds nor removes. A list made before someone else's change is refused.
 */
export async function reorderServicePhotos(
  db: PrismaClient,
  storage: ImageStorage,
  organizationId: string,
  serviceId: string,
  imageIds: readonly string[],
): Promise<StoredImage[]> {
  await db.$transaction(async (tx) => {
    await lockPhotos(tx, serviceId);
    await requireService(tx, organizationId, serviceId);
    const current = (await photoRows(tx, organizationId, serviceId)).map((row) => row.image.id);
    const same = current.length === imageIds.length && imageIds.every((id) => current.includes(id));
    if (!same) throw new DomainError('CONFLICT', PHOTOS_CHANGED);
    await writeOrder(tx, organizationId, serviceId, imageIds);
  });
  return listServicePhotos(db, storage, organizationId, serviceId);
}

/** How long an image may stay unattached before the sweep deletes it (ADR-0018 decision 6). */
export const UNUSED_IMAGE_GRACE_MS = 24 * 60 * 60 * 1000;

/**
 * Refuses, before an upload is read, a trip that is not this business's or already has
 * SERVICE_PHOTOS_MAX photos. Checked again under the lock when the photo is attached.
 */
export async function requireRoomForPhoto(
  db: PrismaClient,
  organizationId: string,
  serviceId: string,
): Promise<void> {
  await requireService(db, organizationId, serviceId);
  const count = await db.servicePhoto.count({ where: { organizationId, serviceId } });
  if (count >= SERVICE_PHOTOS_MAX) throw new DomainError('CONFLICT', TOO_MANY_PHOTOS);
}

/**
 * Deletes images attached to nothing (no trip photo, no website picture in either copy) for
 * longer than the grace period: uploads whose attaching failed, removals whose storage delete
 * failed, and photos of a deleted service. A failure is
 * left for the next run. Returns how many were deleted.
 */
export async function sweepUnusedImages(
  db: PrismaClient,
  storage: ImageStorage,
  now: Date = new Date(),
  batch = 100,
): Promise<{ deleted: number; failed: number }> {
  const stale = await db.image.findMany({
    where: {
      servicePhoto: null,
      siteImages: { none: {} },
      createdAt: { lt: new Date(now.getTime() - UNUSED_IMAGE_GRACE_MS) },
    },
    orderBy: { createdAt: 'asc' },
    take: batch,
    select: { id: true, key: true },
  });
  let deleted = 0;
  let failed = 0;
  for (const image of stale) {
    try {
      await discardImage(db, storage, image);
      deleted += 1;
    } catch {
      failed += 1;
    }
  }
  return { deleted, failed };
}

/** How often the sweep runs: hourly is plenty for a day's grace. */
export const IMAGE_SWEEP_INTERVAL_MS = 60 * 60 * 1000;

/**
 * Runs sweepUnusedImages every `intervalMs`, never two at once in this process, as the hold sweep
 * does (ADR-0005); safe with several instances, since deleting twice is harmless.
 */
export function startImageSweeper(
  deps: {
    db: PrismaClient;
    storage: ImageStorage;
    log: {
      info: (fields: object, message: string) => void;
      error: (fields: object, message: string) => void;
    };
  },
  intervalMs = IMAGE_SWEEP_INTERVAL_MS,
): { stop: () => Promise<void> } {
  let running: Promise<void> | null = null;
  let stopped = false;
  const tick = () => {
    if (running || stopped) return;
    running = sweepUnusedImages(deps.db, deps.storage)
      .then((report) => {
        if (report.deleted + report.failed > 0) {
          deps.log.info({ event: 'image.sweep', ...report }, 'Unused images swept');
        }
      })
      .catch((err: unknown) =>
        deps.log.error(
          { event: 'image.sweep_failed', error: err instanceof Error ? err.name : 'unknown' },
          'Image sweep failed',
        ),
      )
      .finally(() => {
        running = null;
      });
  };
  const timer = setInterval(tick, intervalMs);
  timer.unref();
  return {
    async stop() {
      stopped = true;
      clearInterval(timer);
      await running;
    },
  };
}
