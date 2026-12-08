import type { OrganizationSummary } from '@agova/validation';

// Which organization the signed-in app shows (owner decisions, 2026-12-08; ADR-0012): the one
// last opened, remembered in a cookie holding only its id. A preference, never access: every page
// and the API check membership again, and an id the user no longer belongs to is ignored.

/** Set by the organization pages once opened (see lastOrganizationCookie). */
export const LAST_ORGANIZATION_COOKIE = 'agova_last_org';
export const LAST_ORGANIZATION_MAX_AGE = 365 * 24 * 60 * 60;

/**
 * The Set-Cookie value that remembers an organization. Written by the organization pages in the
 * browser once they have opened, never by the proxy: Next.js hides from the proxy whether a
 * request is a link prefetch, and a menu of organizations prefetches each (2026-12-08). A
 * preference holding only an id the page shows, so not HttpOnly.
 */
export function lastOrganizationCookie(organizationId: string, secure: boolean): string {
  return [
    `${LAST_ORGANIZATION_COOKIE}=${encodeURIComponent(organizationId)}`,
    'Path=/',
    `Max-Age=${LAST_ORGANIZATION_MAX_AGE}`,
    'SameSite=Lax',
    ...(secure ? ['Secure'] : []),
  ].join('; ');
}

/** The remembered organization, if the user still belongs to it; else their only one. */
export function rememberedOrganization(
  organizations: readonly OrganizationSummary[],
  lastId: string | undefined,
): OrganizationSummary | null {
  const last = lastId ? organizations.find((o) => o.id === lastId.toLowerCase()) : undefined;
  if (last) return last;
  return organizations.length === 1 ? organizations[0]! : null;
}

export type StartDestination =
  | { kind: 'organization'; id: string }
  | { kind: 'choose'; lastId: string | null }
  | { kind: 'none' };

/**
 * Where a signed-in user starts (owner decisions, 2026-12-08): straight into their organization
 * when they have one, a chooser for two or more (the last one used marked), and an explanation
 * when they have none (only AGOVA creates organizations for now, ADR-0012).
 */
export function startDestination(
  organizations: readonly OrganizationSummary[],
  lastId: string | undefined,
): StartDestination {
  if (organizations.length === 0) return { kind: 'none' };
  if (organizations.length === 1) return { kind: 'organization', id: organizations[0]!.id };
  return { kind: 'choose', lastId: rememberedOrganization(organizations, lastId)?.id ?? null };
}
