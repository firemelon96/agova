// A business's public address, without Zod: the marketing page's browser script uses it alone
// (`@agova/validation/slug`).

export const ORGANIZATION_SLUG_MIN_LENGTH = 3;
export const ORGANIZATION_SLUG_MAX_LENGTH = 40;

/**
 * Words that cannot be a public page's address: they name Kumpas's own pages and roles, or could
 * pass for Kumpas itself (or AGOVA, its former name) on a page a business controls.
 */
export const RESERVED_ORGANIZATION_SLUGS: ReadonlySet<string> = new Set([
  'about',
  'account',
  'admin',
  'agova',
  'api',
  'app',
  'auth',
  'b',
  'billing',
  'book',
  'booking',
  'bookings',
  'dashboard',
  'design-system',
  'docs',
  'find',
  'forgot-password',
  'help',
  'kumpas',
  'login',
  'new',
  'o',
  'privacy',
  'reset-password',
  'root',
  'security',
  'settings',
  'sign-in',
  'sign-out',
  'sign-up',
  'status',
  'support',
  'system',
  'terms',
  'www',
]);

/** The address used when a name gives nothing usable (owner decision, 2026-12-07). */
export const FALLBACK_ORGANIZATION_SLUG = 'business';

/**
 * The public page's address made from the organization's name (owner decision, 2026-12-07):
 * accents removed, lowercase, every other run of characters a single hyphen, at most 40
 * characters. A name too short or reserved gets "-business" added; one with nothing usable is
 * "business". The backfill migration 20261207120000_organization_slug_from_name repeats these
 * rules in SQL.
 */
export function slugFromName(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, ORGANIZATION_SLUG_MAX_LENGTH)
    .replace(/-+$/, '');
  if (slug === '') return FALLBACK_ORGANIZATION_SLUG;
  if (slug.length < ORGANIZATION_SLUG_MIN_LENGTH || RESERVED_ORGANIZATION_SLUGS.has(slug)) {
    return `${slug}-${FALLBACK_ORGANIZATION_SLUG}`;
  }
  return slug;
}
