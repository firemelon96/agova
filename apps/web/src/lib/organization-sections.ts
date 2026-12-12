import type { OrganizationAction } from '@agova/validation';

// The organization's sections in the signed-in app's sidebar (ADR-0012). Sections the member's
// role cannot use are not shown; the API refuses them anyway.

export type OrganizationSectionKey =
  | 'overview'
  | 'bookings'
  | 'departures'
  | 'services'
  | 'public-page'
  | 'website'
  | 'members'
  | 'payments';

export interface OrganizationSection {
  key: OrganizationSectionKey;
  label: string;
  href: string;
}

const SECTIONS: {
  key: OrganizationSectionKey;
  label: string;
  path: string;
  needs?: OrganizationAction;
}[] = [
  { key: 'overview', label: 'Overview', path: '' },
  { key: 'bookings', label: 'Bookings', path: '/bookings', needs: 'bookings:manage' },
  { key: 'departures', label: 'Departures', path: '/departures' },
  { key: 'services', label: 'Services', path: '/services' },
  // Every member may read the public page settings; the owner and admins edit them.
  { key: 'public-page', label: 'Public page', path: '/public-page' },
  // Every member may read the website (ADR-0017); the page says which plan includes it.
  { key: 'website', label: 'Website', path: '/website' },
  { key: 'members', label: 'Members', path: '/members', needs: 'members:view' },
  { key: 'payments', label: 'Payments', path: '/payments', needs: 'gateway:manage' },
];

/** The sections this member may open in the organization, in sidebar order. */
export function organizationSections(
  organizationId: string,
  permissions: readonly OrganizationAction[],
): OrganizationSection[] {
  const base = `/o/${organizationId}`;
  return SECTIONS.filter((s) => !s.needs || permissions.includes(s.needs)).map((s) => ({
    key: s.key,
    label: s.label,
    href: `${base}${s.path}`,
  }));
}

/** The section a path belongs to: the longest section address it starts with. */
export function activeSection(
  pathname: string,
  sections: readonly OrganizationSection[],
): OrganizationSectionKey | null {
  let best: OrganizationSection | null = null;
  for (const section of sections) {
    const matches = pathname === section.href || pathname.startsWith(`${section.href}/`);
    if (matches && (!best || section.href.length > best.href.length)) best = section;
  }
  return best?.key ?? null;
}

/** Up to two initials for an avatar: "Ana Reyes" → "AR", "ana@x.test" → "A". */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? [words[0]![0], words[words.length - 1]![0]] : [words[0]?.[0]];
  return letters.filter(Boolean).join('').toUpperCase() || '?';
}

/**
 * The badge on Bookings for guests' requests waiting for an answer (pre-pilot fix, 2026-12-09):
 * null for none, the count, or "99+".
 */
export function requestBadge(count: number | null): string | null {
  if (count === null || count <= 0) return null;
  return count > 99 ? '99+' : String(count);
}
