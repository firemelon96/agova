import { z } from 'zod';

// Images (ADR-0018): photos stored on Cloudflare R2, uploaded through the API, which checks each
// file by its content and stores a clean WebP copy. Trip photos first.

/** At most 10 MB a file (owner decision, 2026-12-13). */
export const IMAGE_UPLOAD_MAX_BYTES = 10 * 1024 * 1024;
/** The stored copy's longest side, in pixels. */
export const IMAGE_MAX_EDGE = 2000;
/** What an upload may be, by its content (owner decision, 2026-12-13). */
export const IMAGE_UPLOAD_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
/** At most 10 photos a trip (owner decision, 2026-12-13). */
export const SERVICE_PHOTOS_MAX = 10;

export const imageIdSchema = z.uuid();

/** One stored image as clients see it: where to load it, and its size for layout. */
export const imageSchema = z.object({
  id: imageIdSchema,
  url: z.url(),
  width: z.number().int().min(1).max(IMAGE_MAX_EDGE),
  height: z.number().int().min(1).max(IMAGE_MAX_EDGE),
});
export type StoredImage = z.infer<typeof imageSchema>;

/** GET .../services/:serviceId/photos, and the answer to each change: the photos, in order. */
export const servicePhotosResponseSchema = z.object({
  photos: z.array(imageSchema).max(SERVICE_PHOTOS_MAX),
});
export type ServicePhotosResponse = z.infer<typeof servicePhotosResponseSchema>;

/**
 * PUT .../services/:serviceId/photos: the trip's photos in their new order, each once. It
 * reorders; it neither adds nor removes (upload adds, DELETE removes), so the API refuses a list
 * that is not the same photos.
 */
export const reorderServicePhotosSchema = z
  .object({
    imageIds: z.array(imageIdSchema).max(SERVICE_PHOTOS_MAX),
  })
  .refine((body) => new Set(body.imageIds).size === body.imageIds.length, {
    message: 'Each photo can appear only once.',
    path: ['imageIds'],
  });
export type ReorderServicePhotos = z.infer<typeof reorderServicePhotosSchema>;
