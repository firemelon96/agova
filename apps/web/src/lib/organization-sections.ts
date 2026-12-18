import type { OrganizationAction, OrganizationPlan } from '@agova/validation';

// The organization's sections in the signed-in app's sidebar (ADR-0012). Sections the member's
// role cannot use are not shown; the API refuses them anyway. The business's plan picks one entry
// (ADR-0017, owner decisions 2026-12-15): "Website" on the Website plan, otherwise "Business
// details".

export type OrganizationSectionKey =
  | 'overview'
  | 'bookings'
  | 'departures'
  | 'services'
  | 'website'
  | 'business-details'
  | 'members'
  | 'payments';

export interface OrganizationSection {
  key: OrganizationSectionKey;
  label: string;
  href: string;
  /** Other addresses that belong to this section, with the pages below them. */
  alsoAt?: string[];
}

const SECTIONS: {
  key: OrganizationSectionKey;
  label: string;
  path: string;
  needs?: OrganizationAction;
  /** Shown only on this plan. */
  plan?: OrganizationPlan;
  alsoAt?: string[];
}[] = [
  { key: 'overview', label: 'Overview', path: '' },
  { key: 'bookings', label: 'Bookings', path: '/bookings', needs: 'bookings:manage' },
  { key: 'departures', label: 'Departures', path: '/departures' },
  { key: 'services', label: 'Services', path: '/services' },
  // Every member may read the website and the business details (ADR-0017, ADR-0012); the owner
  // and admins edit them. On the Website plan, "Website" holds both (/public-page redirects into
  // it). On "Booking page and widget", "Business details" holds the details and a way to ask for
  // a website; the locked website editor, with its kept draft, stays reachable from there.
  { key: 'website', label: 'Website', path: '/website', plan: 'WEBSITE', alsoAt: ['/public-page'] },
  {
    key: 'business-details',
    label: 'Business details',
    path: '/public-page',
    plan: 'BOOKING_PAGE',
    alsoAt: ['/website'],
  },
  { key: 'members', label: 'Members', path: '/members', needs: 'members:view' },
  { key: 'payments', label: 'Payments', path: '/payments', needs: 'gateway:manage' },
];

/** The sections this member may open in the organization on its plan, in sidebar order. */
export function organizationSections(
  organizationId: string,
  permissions: readonly OrganizationAction[],
  plan: OrganizationPlan,
): OrganizationSection[] {
  const base = `/o/${organizationId}`;
  return SECTIONS.filter(
    (s) => (!s.needs || permissions.includes(s.needs)) && (!s.plan || s.plan === plan),
  ).map((s) => ({
    key: s.key,
    label: s.label,
    href: `${base}${s.path}`,
    ...(s.alsoAt ? { alsoAt: s.alsoAt.map((path) => `${base}${path}`) } : {}),
  }));
}

/** The section a path belongs to: the longest section address it starts with. */
export function activeSection(
  pathname: string,
  sections: readonly OrganizationSection[],
): OrganizationSectionKey | null {
  let best: { key: OrganizationSectionKey; length: number } | null = null;
  for (const section of sections) {
    for (const href of [section.href, ...(section.alsoAt ?? [])]) {
      const matches = pathname === href || pathname.startsWith(`${href}/`);
      if (matches && (!best || href.length > best.length))
        best = { key: section.key, length: href.length };
    }
  }
  return best?.key ?? null;
}

// Pages below a section, for the breadcrumb's last part (Current app board, TopBar).
const SUB_PAGES: { section: OrganizationSectionKey[]; path: RegExp; label: string }[] = [
  { section: ['bookings'], path: /^\/bookings\/new$/, label: 'New booking' },
  { section: ['bookings'], path: /^\/bookings\/[^/]+$/, label: 'Booking' },
  { section: ['services'], path: /^\/services\/new$/, label: 'New service' },
  { section: ['services'], path: /^\/services\/[^/]+$/, label: 'Service' },
  { section: ['website', 'business-details'], path: /^\/website\/preview$/, label: 'Preview' },
  { section: ['business-details'], path: /^\/website$/, label: 'Website' },
];

export interface Breadcrumb {
  section: OrganizationSection;
  /** The page below the section, when the path is one; the section is then a link. */
  page: string | null;
}

/** The breadcrumb after the organization's name; null on the Overview or outside a section. */
export function breadcrumb(
  pathname: string,
  organizationId: string,
  sections: readonly OrganizationSection[],
): Breadcrumb | null {
  const key = activeSection(pathname, sections);
  const section = sections.find((s) => s.key === key);
  if (!section || section.key === 'overview') return null;
  const rest = pathname.slice(`/o/${organizationId}`.length);
  const sub = SUB_PAGES.find((p) => p.section.includes(section.key) && p.path.test(rest));
  return { section, page: sub?.label ?? null };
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
