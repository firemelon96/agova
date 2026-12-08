import {
  membersResponseSchema,
  organizationResponseSchema,
  organizationsResponseSchema,
  type Member,
  type OrganizationResponse,
  type OrganizationRole,
  type OrganizationSummary,
} from '@agova/validation';
import { cache } from 'react';

const TIMEOUT_MS = 3000;

export type OrganizationsResult =
  | { state: 'ok'; organizations: OrganizationSummary[] }
  | { state: 'signed-out' }
  | { state: 'unavailable' };

export type OrganizationResult =
  | ({ state: 'ok' } & OrganizationResponse)
  | { state: 'not-found' }
  | { state: 'signed-out' }
  | { state: 'unavailable' };

const ROLE_LABELS: Record<OrganizationRole, string> = {
  OWNER: 'Owner',
  ADMIN: 'Admin',
  STAFF: 'Staff',
};

export function roleLabel(role: OrganizationRole): string {
  return ROLE_LABELS[role];
}

/**
 * Whether the owner typed the organization's name to confirm a transfer of ownership. Spaces
 * around it are ignored; case is not, so the owner reads the name rather than guessing it.
 */
export function confirmsOrganizationName(typed: string, organizationName: string): boolean {
  return typed.trim() === organizationName.trim();
}

/**
 * GETs JSON from the API with the browser's cookie. Null when the API cannot be reached; the body
 * only for 2xx answers.
 */
export async function getJson(
  url: string,
  cookieHeader: string,
  fetchImpl: typeof fetch,
): Promise<{ status: number; body: unknown } | null> {
  try {
    const response = await fetchImpl(url, {
      headers: { cookie: cookieHeader },
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return { status: response.status, body: response.ok ? await response.json() : null };
  } catch {
    return null;
  }
}

/**
 * The signed-in user's organizations, by forwarding the browser's cookie to the API. The API
 * decides membership (ADR-0012); the web app only displays the answer.
 */
// Cached per request: the signed-in app's layout and the page both use it.
export const getOrganizations = cache(async function getOrganizations(
  apiBaseUrl: string,
  cookieHeader: string | null,
  fetchImpl: typeof fetch = fetch,
): Promise<OrganizationsResult> {
  if (!cookieHeader) return { state: 'signed-out' };
  const result = await getJson(`${apiBaseUrl}/api/v1/organizations`, cookieHeader, fetchImpl);
  if (!result) return { state: 'unavailable' };
  if (result.status === 401) return { state: 'signed-out' };
  const parsed = organizationsResponseSchema.safeParse(result.body);
  return parsed.success
    ? { state: 'ok', organizations: parsed.data.organizations }
    : { state: 'unavailable' };
});

/** One organization and the user's role in it. Not a member, or no such organization: not-found. */
// Cached per request: the signed-in app's layout and the page both use it.
export const getOrganization = cache(async function getOrganization(
  apiBaseUrl: string,
  cookieHeader: string | null,
  organizationId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<OrganizationResult> {
  if (!cookieHeader) return { state: 'signed-out' };
  const result = await getJson(
    `${apiBaseUrl}/api/v1/organizations/${encodeURIComponent(organizationId)}`,
    cookieHeader,
    fetchImpl,
  );
  if (!result) return { state: 'unavailable' };
  if (result.status === 401) return { state: 'signed-out' };
  if (result.status === 404) return { state: 'not-found' };
  const parsed = organizationResponseSchema.safeParse(result.body);
  return parsed.success ? { state: 'ok', ...parsed.data } : { state: 'unavailable' };
});

export type MembersResult =
  | { state: 'ok'; members: Member[] }
  | { state: 'forbidden' }
  | { state: 'not-found' }
  | { state: 'signed-out' }
  | { state: 'unavailable' };

/** The organization's members, if the user's role may see them (owners and admins). */
export async function getMembers(
  apiBaseUrl: string,
  cookieHeader: string | null,
  organizationId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<MembersResult> {
  if (!cookieHeader) return { state: 'signed-out' };
  const result = await getJson(
    `${apiBaseUrl}/api/v1/organizations/${encodeURIComponent(organizationId)}/members`,
    cookieHeader,
    fetchImpl,
  );
  if (!result) return { state: 'unavailable' };
  if (result.status === 401) return { state: 'signed-out' };
  if (result.status === 403) return { state: 'forbidden' };
  if (result.status === 404) return { state: 'not-found' };
  const parsed = membersResponseSchema.safeParse(result.body);
  return parsed.success ? { state: 'ok', members: parsed.data.members } : { state: 'unavailable' };
}
