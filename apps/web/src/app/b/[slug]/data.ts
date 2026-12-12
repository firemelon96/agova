import { headers } from 'next/headers';
import { getServerEnv } from '@/env';
import { getPublicCatalog, getPublicWebsite } from '@/lib/public';

/** An address that could exist (the API checks it); anything else is not found without a call. */
export function isSlugShape(slug: string): boolean {
  return /^[a-z0-9-]{3,40}$/.test(slug);
}

/** What every public page needs for the API: its address and the guest's forwarded IP. */
export async function publicContext(): Promise<{
  apiBaseUrl: string;
  forwardedFor: string | null;
}> {
  return {
    apiBaseUrl: getServerEnv().API_INTERNAL_URL,
    forwardedFor: (await headers()).get('x-forwarded-for'),
  };
}

/** The business and its published services (one API call per request, shared by the layout). */
export async function loadCatalog(slug: string) {
  if (!isSlugShape(slug)) return { state: 'not-found' as const };
  const { apiBaseUrl, forwardedFor } = await publicContext();
  return getPublicCatalog(apiBaseUrl, forwardedFor, slug);
}

/**
 * The published website, or null: none published, or the website could not be read, in which
 * case the page shows the trip list rather than an error (ADR-0017).
 */
export async function loadWebsite(slug: string) {
  if (!isSlugShape(slug)) return null;
  const { apiBaseUrl, forwardedFor } = await publicContext();
  const result = await getPublicWebsite(apiBaseUrl, forwardedFor, slug);
  return result.state === 'ok' ? result.website : null;
}
