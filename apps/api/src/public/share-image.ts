import type { PrismaClient } from '@agova/db';
import { makeShareImage } from '../media/images';
import type { ImageStorage } from '../media/storage';

// The picture a shared link shows, as on Facebook or Messenger (ADR-0006 decision 6): a JPEG made
// from a photo guests can already see on the page. A trip's link shows the trip's first photo; the
// business's link shows its live website's cover photo, or else its first trip's first photo.
// Trip photos show only on the Website plan (ADR-0017, amended 2026-12-15), so only then.

interface StoredRef {
  id: string;
  key: string;
}

/** Which image a shared link shows, or null when it shows none. Only what guests can see. */
export async function findShareImage(
  db: PrismaClient,
  organizationId: string,
  serviceId: string | null,
): Promise<StoredRef | null> {
  const image = { select: { id: true, key: true } } as const;
  const firstPhotoOf = (where: object) =>
    db.servicePhoto.findFirst({
      where: {
        organizationId,
        position: 0,
        service: { status: 'PUBLISHED', organization: { plan: 'WEBSITE' }, ...where },
      },
      // The trip list's order, so the business's link shows its first listed trip.
      orderBy: [{ service: { name: 'asc' } }, { service: { id: 'asc' } }],
      select: { image },
    });
  if (serviceId !== null) return (await firstPhotoOf({ id: serviceId }))?.image ?? null;
  const cover = await db.siteImage.findFirst({
    where: {
      organizationId,
      copy: 'PUBLISHED',
      slot: 'COVER',
      // As the website page: live, on the Website plan, and published.
      organization: { plan: 'WEBSITE', site: { live: true, publishedAt: { not: null } } },
    },
    select: { image },
  });
  return cover?.image ?? (await firstPhotoOf({}))?.image ?? null;
}

/**
 * Previews made, or being made, in this process, by image id: an image never changes under its id.
 * Crawlers that arrive together for a newly shared link wait for one decode.
 */
const MADE_MAX = 32;
const made = new Map<string, Promise<Buffer | null>>();

/**
 * The JPEG preview of a stored image, made once per process and kept for the next crawler. Null if
 * the object is gone (removed since the page was read). Only what findShareImage chose reaches
 * here, so a removed image, no longer chosen, is never served from what is kept.
 */
export function shareImageJpeg(storage: ImageStorage, image: StoredRef): Promise<Buffer | null> {
  const kept = made.get(image.id);
  if (kept) return kept;
  const making = (async () => {
    const stored = await storage.get(image.key);
    return stored ? makeShareImage(stored) : null;
  })();
  if (made.size >= MADE_MAX) {
    const oldest = made.keys().next().value;
    if (oldest !== undefined) made.delete(oldest);
  }
  made.set(image.id, making);
  // A failure or a missing object is not kept: the next request tries again.
  making.then(
    (jpeg) => {
      if (!jpeg) made.delete(image.id);
    },
    () => made.delete(image.id),
  );
  return making;
}
