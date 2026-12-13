import { IMAGE_UPLOAD_MAX_BYTES, IMAGE_UPLOAD_TYPES } from '@agova/validation';

/**
 * Why a picked file cannot be uploaded, before sending it, or null. The API decides by the file's
 * content (ADR-0018); this only spares a wait for what it would refuse anyway.
 */
export function photoFileProblem(file: {
  name: string;
  type: string;
  size: number;
}): string | null {
  if (/^image\/hei[cf]$/.test(file.type) || /\.hei[cf]$/i.test(file.name)) {
    return `${file.name} is an iPhone HEIC photo. Save it as JPEG, then upload it.`;
  }
  if (!(IMAGE_UPLOAD_TYPES as readonly string[]).includes(file.type)) {
    return `${file.name} is not a JPEG, PNG or WebP photo.`;
  }
  if (file.size > IMAGE_UPLOAD_MAX_BYTES) return `${file.name} is larger than 10 MB.`;
  return null;
}

/** The photos in a new order: the one at `from` moved to `to`. */
export function movePhoto<T>(photos: readonly T[], from: number, to: number): T[] {
  const next = [...photos];
  const [moved] = next.splice(from, 1);
  if (moved !== undefined) next.splice(to, 0, moved);
  return next;
}

/**
 * Whether Next.js may resize this photo for each screen: only one from the bucket's public origin
 * (next.config.ts lists that origin alone). Others, such as photos kept in memory locally, are
 * shown as stored: already at most 2000 px (ADR-0018).
 */
export function isResizable(url: string, mediaOrigin: string | undefined): boolean {
  return mediaOrigin !== undefined && url.startsWith(`${mediaOrigin}/i/`);
}
