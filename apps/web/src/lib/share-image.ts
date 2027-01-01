import { headers } from 'next/headers';

// The picture a shared link shows, as on Facebook or Messenger (ADR-0006 decision 6), 1200 × 630: a
// JPEG the API makes from the website's cover or a trip's first photo, or without one the card in
// share-card.ts.

const SIZE = { width: 1200, height: 630 } as const;
const HOST = /^[a-z0-9.-]+(:\d{1,5})?$/i;

/**
 * This request's public origin, from the headers the reverse proxy sets (or the Host header
 * locally); null if they do not look like an origin. Link preview pictures need a full address.
 */
export async function requestOrigin(): Promise<string | null> {
  const list = await headers();
  const first = (name: string) => list.get(name)?.split(',')[0]?.trim() || null;
  const host = first('x-forwarded-host') ?? first('host');
  // Production sits behind an https reverse proxy: never offer an http address there.
  const proto =
    first('x-forwarded-proto') ?? (process.env.NODE_ENV === 'production' ? 'https' : 'http');
  if (!host || !HOST.test(host) || (proto !== 'http' && proto !== 'https')) return null;
  return `${proto}://${host}`;
}

/**
 * The share picture's address for a business's page, or a trip's when `serviceId` is given.
 * `imageId`, the photo it shows, makes a changed photo a new address, so sites that keep the old
 * picture fetch the new one (the API ignores it).
 */
export function shareImagePath(slug: string, imageId: string, serviceId?: string): string {
  const query = new URLSearchParams(serviceId ? { trip: serviceId, v: imageId } : { v: imageId });
  return `/api/v1/public/organizations/${encodeURIComponent(slug)}/share-image?${query}`;
}

/**
 * Open Graph and X (Twitter) fields for a page with a picture to share; empty without one, or
 * when this request's origin is unknown.
 */
export async function shareImageMetadata(
  path: string | null,
  alt: string,
  type: 'image/jpeg' | 'image/png' = 'image/jpeg',
): Promise<{
  openGraph?: {
    images: { url: string; width: number; height: number; type: string; alt: string }[];
  };
  twitter?: { card: 'summary_large_image'; images: string[] };
}> {
  const origin = path ? await requestOrigin() : null;
  if (!path || !origin) return {};
  const url = `${origin}${path}`;
  return {
    openGraph: { images: [{ url, ...SIZE, type, alt }] },
    twitter: { card: 'summary_large_image', images: [url] },
  };
}
