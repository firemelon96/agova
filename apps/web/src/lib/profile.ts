import {
  organizationProfileResponseSchema,
  type OrganizationProfileResponse,
} from '@agova/validation';
import { getJson } from './organizations';

// Public page settings in the web app (owner decision, 2026-12-08; ADR-0012). The API decides
// who may read and save them; this only reads its answer.

export type ProfileResult =
  | ({ state: 'ok' } & OrganizationProfileResponse)
  | { state: 'not-found' }
  | { state: 'signed-out' }
  | { state: 'unavailable' };

/** The organization's name and public page settings, for any member. */
export async function getOrganizationProfile(
  apiBaseUrl: string,
  cookieHeader: string | null,
  organizationId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ProfileResult> {
  if (!cookieHeader) return { state: 'signed-out' };
  const result = await getJson(
    `${apiBaseUrl}/api/v1/organizations/${encodeURIComponent(organizationId)}/profile`,
    cookieHeader,
    fetchImpl,
  );
  if (!result) return { state: 'unavailable' };
  if (result.status === 401) return { state: 'signed-out' };
  if (result.status === 404) return { state: 'not-found' };
  const parsed = organizationProfileResponseSchema.safeParse(result.body);
  return parsed.success ? { state: 'ok', ...parsed.data } : { state: 'unavailable' };
}
