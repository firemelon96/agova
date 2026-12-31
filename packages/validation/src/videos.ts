import { z } from 'zod';
import { imageSchema } from './images';

// Highlight videos (ADR-0018 decision 9): one short portrait clip a trip, without sound. The
// owner's browser converts it to one exact format; the API checks the file against it.

/** At most 10 MB a stored video: it is uploaded through the API like a photo. */
export const VIDEO_MAX_BYTES = 10 * 1024 * 1024;
/** At most 30 seconds (owner decision, 2026-12-31). */
export const VIDEO_MAX_SECONDS = 30;
/** What the API accepts: a frame or two over 30 seconds is still a 30-second video. */
export const VIDEO_MAX_DURATION_MS = VIDEO_MAX_SECONDS * 1000 + 500;
/** Every stored video is upright 9:16, at exactly this size. */
export const VIDEO_WIDTH = 720;
export const VIDEO_HEIGHT = 1280;
/** The picture shown before the video plays: with a full-size video it still fits one request. */
export const VIDEO_POSTER_MAX_BYTES = 512 * 1024;

export const serviceVideoSchema = z.object({
  id: z.uuid(),
  url: z.url(),
  durationMs: z.number().int().min(1).max(VIDEO_MAX_DURATION_MS),
  bytes: z.number().int().min(1).max(VIDEO_MAX_BYTES),
  /** The frame guests see before the video plays. */
  poster: imageSchema,
});
export type ServiceVideo = z.infer<typeof serviceVideoSchema>;

/** GET .../services/:serviceId/video, and the answer to each change: the trip's video, or none. */
export const serviceVideoResponseSchema = z.object({ video: serviceVideoSchema.nullable() });
export type ServiceVideoResponse = z.infer<typeof serviceVideoResponseSchema>;
