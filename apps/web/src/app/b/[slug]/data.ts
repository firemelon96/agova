import { headers } from 'next/headers';
import { getServerEnv } from '@/env';
import { getPublicCatalog } from '@/lib/public';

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
