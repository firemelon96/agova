import {
  guestBookingResponseSchema,
  publicCatalogResponseSchema,
  publicDeparturesResponseSchema,
  publicWebsiteResponseSchema,
  type GuestBookingResponse,
  type PublicCatalogResponse,
  type PublicDeparture,
  type PublicWebsiteResponse,
} from '@agova/validation';
import { cache } from 'react';

// The public booking page's reads (ADR-0004 slice 2), made by the web app's server. No cookie:
// guests have no account. The guest's X-Forwarded-For is passed on, so the API's per-client
// rate limit counts the guest, not the web server (ADR-0009 checklist).

const TIMEOUT_MS = 3000;

export type PublicResult<T> =
  ({ state: 'ok' } & T) | { state: 'not-found' } | { state: 'unavailable' };

async function getPublicJson(
  url: string,
  forwardedFor: string | null,
  fetchImpl: typeof fetch,
): Promise<{ status: number; body: unknown } | null> {
  try {
    const response = await fetchImpl(url, {
      headers: forwardedFor ? { 'x-forwarded-for': forwardedFor } : {},
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return { status: response.status, body: response.ok ? await response.json() : null };
  } catch {
    return null;
  }
}

function parseResult<T>(
  result: { status: number; body: unknown } | null,
  parse: (body: unknown) => T | null,
): PublicResult<T> {
  if (!result) return { state: 'unavailable' };
  if (result.status === 404) return { state: 'not-found' };
  if (result.status !== 200) return { state: 'unavailable' };
  const data = parse(result.body);
  return data ? { state: 'ok', ...data } : { state: 'unavailable' };
}

const slugPath = (slug: string) => `/api/v1/public/organizations/${encodeURIComponent(slug)}`;

/** The business and its published services. Cached per request: metadata and page both use it. */
export const getPublicCatalog = cache(
  async (
    apiBaseUrl: string,
    forwardedFor: string | null,
    slug: string,
    fetchImpl: typeof fetch = fetch,
  ): Promise<PublicResult<PublicCatalogResponse>> =>
    parseResult(
      await getPublicJson(`${apiBaseUrl}${slugPath(slug)}`, forwardedFor, fetchImpl),
      (b) => {
        const parsed = publicCatalogResponseSchema.safeParse(b);
        return parsed.success ? parsed.data : null;
      },
    ),
);

/**
 * The business's published website, or `website: null` when none shows (ADR-0017): the page then
 * shows the trip list. Cached per request: metadata and page both use it.
 */
export const getPublicWebsite = cache(
  async (
    apiBaseUrl: string,
    forwardedFor: string | null,
    slug: string,
    fetchImpl: typeof fetch = fetch,
  ): Promise<PublicResult<PublicWebsiteResponse>> =>
    parseResult(
      await getPublicJson(`${apiBaseUrl}${slugPath(slug)}/website`, forwardedFor, fetchImpl),
      (b) => {
        const parsed = publicWebsiteResponseSchema.safeParse(b);
        return parsed.success ? parsed.data : null;
      },
    ),
);

/** Open departures on the local dates `from` to `to`, optionally of one service. */
export async function getPublicDepartures(
  apiBaseUrl: string,
  forwardedFor: string | null,
  slug: string,
  query: { from: string; to: string; serviceId?: string },
  fetchImpl: typeof fetch = fetch,
): Promise<PublicResult<{ departures: PublicDeparture[]; truncated: boolean }>> {
  const params = new URLSearchParams({ from: query.from, to: query.to });
  if (query.serviceId) params.set('serviceId', query.serviceId);
  return parseResult(
    await getPublicJson(
      `${apiBaseUrl}${slugPath(slug)}/departures?${params}`,
      forwardedFor,
      fetchImpl,
    ),
    (b) => {
      const parsed = publicDeparturesResponseSchema.safeParse(b);
      return parsed.success ? parsed.data : null;
    },
  );
}

/** A guest's booking by its reference and link token. A wrong token is simply not found. */
export const getGuestBooking = cache(
  async (
    apiBaseUrl: string,
    forwardedFor: string | null,
    slug: string,
    reference: string,
    token: string,
    fetchImpl: typeof fetch = fetch,
  ): Promise<PublicResult<GuestBookingResponse>> =>
    parseResult(
      await getPublicJson(
        `${apiBaseUrl}${slugPath(slug)}/bookings/${encodeURIComponent(reference)}?${new URLSearchParams({ t: token })}`,
        forwardedFor,
        fetchImpl,
      ),
      (b) => {
        const parsed = guestBookingResponseSchema.safeParse(b);
        return parsed.success ? parsed.data : null;
      },
    ),
);
