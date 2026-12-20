import { z } from 'zod';

// Organizations and memberships (ADR-0002, ADR-0012). Shape only: who may see or change what is
// decided by the API.

/** Roles at launch (ADR-0012). */
export const organizationRoleSchema = z.enum(['OWNER', 'ADMIN', 'STAFF']);
export type OrganizationRole = z.infer<typeof organizationRoleSchema>;

/**
 * A business's plan (ADR-0017): BOOKING_PAGE is "Booking page and widget"; WEBSITE adds a
 * website from a preset. Set by the Kumpas team; nothing is billed (PD-008).
 */
export const organizationPlanSchema = z.enum(['BOOKING_PAGE', 'WEBSITE']);
export type OrganizationPlan = z.infer<typeof organizationPlanSchema>;

/** The timezone new organizations get when none is given: the Palawan pilot's. */
export const DEFAULT_ORGANIZATION_TIMEZONE = 'Asia/Manila';

let canonicalTimezones: Set<string> | undefined;

/** Canonical IANA names known to this runtime, plus UTC. Aliases such as US/Pacific are refused. */
export function isCanonicalTimezone(value: string): boolean {
  canonicalTimezones ??= new Set([...Intl.supportedValuesOf('timeZone'), 'UTC']);
  return canonicalTimezones.has(value);
}

export const timezoneSchema = z
  .string()
  .trim()
  .refine(isCanonicalTimezone, 'Use an IANA timezone such as Asia/Manila');

// Line breaks, control and invisible direction characters: names go into email subjects and
// single lines of email bodies (ADR-0012).
const UNSAFE_NAME_CHARACTERS = /[\p{Cc}\p{Cf}\u2028\u2029]/u;
export const NO_LINE_BREAKS = 'Use letters, numbers and punctuation only, on one line.';

/** Whether a name is safe to show on one line: no control or invisible direction characters. */
export function isOneLine(value: string): boolean {
  return !UNSAFE_NAME_CHARACTERS.test(value);
}

/**
 * Longest name a person may have, in characters (owner decision, ADR-0012). The database checks
 * the same limit on `user.name`.
 */
export const PERSON_NAME_MAX_LENGTH = 100;

/** A person's name: one line, 1–100 characters. */
export const personNameSchema = z
  .string()
  .trim()
  .min(1, 'Enter their name.')
  .max(PERSON_NAME_MAX_LENGTH, `Use at most ${PERSON_NAME_MAX_LENGTH} characters.`)
  .refine((value) => !UNSAFE_NAME_CHARACTERS.test(value), NO_LINE_BREAKS);

export const organizationNameSchema = z
  .string()
  .trim()
  .min(1, 'Enter the organization name.')
  .max(200, 'Use at most 200 characters.')
  .refine((value) => !UNSAFE_NAME_CHARACTERS.test(value), NO_LINE_BREAKS);

// Characters that pass for the letters of "kumpas" and "agova", after lowercasing and NFKD:
// digits and symbols, and look-alikes from other scripts, small capitals and "fancy text"
// (security review, 2026-12-08; Kumpas letters added with the rename, ADR-0013).
const LOOK_ALIKES: Record<string, string> = {
  '4': 'a',
  '@': 'a',
  а: 'a', // Cyrillic a
  α: 'a', // Greek alpha
  λ: 'a', // Greek lambda, as in a stylised Λ
  ɑ: 'a', // Latin alpha
  ᴀ: 'a', // small capital A
  ꭺ: 'a', // Cherokee A
  '6': 'g',
  '9': 'g',
  ɡ: 'g', // Latin script g
  ɢ: 'g', // small capital G
  ǥ: 'g', // g with stroke
  ԍ: 'g', // Cyrillic komi sje
  ց: 'g', // Armenian co
  ꮐ: 'g', // Cherokee G
  '0': 'o',
  о: 'o', // Cyrillic o
  ο: 'o', // Greek omicron
  օ: 'o', // Armenian oh
  ø: 'o', // o with stroke
  ɵ: 'o', // barred o
  ᴏ: 'o', // small capital O
  ꮻ: 'o', // Cherokee O
  ν: 'v', // Greek nu
  ѵ: 'v', // Cyrillic izhitsa
  ʋ: 'v', // v with hook
  ᴠ: 'v', // small capital V
  ꮩ: 'v', // Cherokee V
  к: 'k', // Cyrillic ka
  κ: 'k', // Greek kappa
  ᴋ: 'k', // small capital K
  υ: 'u', // Greek upsilon
  ս: 'u', // Armenian seh
  ᴜ: 'u', // small capital U
  μ: 'u', // Greek mu
  м: 'm', // Cyrillic em
  ᴍ: 'm', // small capital M
  р: 'p', // Cyrillic er
  ρ: 'p', // Greek rho
  ᴘ: 'p', // small capital P
  '5': 's',
  $: 's',
  ѕ: 's', // Cyrillic dze
  ꜱ: 's', // small capital S
};

/**
 * The names a business may not pass for (ADR-0013): Kumpas, and AGOVA, the name before the
 * rename, which older emails and links still carry.
 */
const BRAND_NAMES = ['kumpas', 'agova'] as const;

/**
 * Whether letters read as `brand`: each is that letter, or a letter from another script that
 * could stand for it ("?"), with at least three in five real ones, so a disguise using a
 * character not listed above is still caught.
 */
function readsAs(letters: string, brand: string): boolean {
  if (letters.length !== brand.length) return false;
  let real = 0;
  for (let i = 0; i < brand.length; i += 1) {
    if (letters[i] === brand[i]) real += 1;
    else if (letters[i] !== '?') return false;
  }
  return real >= Math.ceil(brand.length * 0.6);
}

/** The name's words, folded: accents removed, look-alikes mapped, other scripts' letters "?". */
function foldedWords(name: string): string[] {
  const folded = name
    .replace(/\(\)/g, 'o')
    .replace(/rn/gi, 'm')
    .replace(/\\\//g, 'v')
    .normalize('NFKD')
    .toLowerCase()
    .replace(/\p{M}/gu, '');
  return [...folded]
    .map((c) => LOOK_ALIKES[c] ?? c)
    .map((c) => (/[a-z]/.test(c) ? c : /\p{L}/u.test(c) ? '?' : ' '))
    .join('')
    .split(' ')
    .filter((word) => word !== '');
}

/**
 * Whether a business name looks like Kumpas or AGOVA (owner decision, 2026-12-08; ADR-0012,
 * ADR-0013): a word that contains it ("Kumpas Support", "mykumpastours", "KUMPA5", "KUМPAS",
 * "kurnpas"), or words that spell exactly it when run together ("K U M P A S", "K.U.M.P.A.S",
 * "KUM PAS"). Words that only share letters across a space ("Santiago Van Rentals") are fine. A
 * business named so would pass for Kumpas in Kumpas-branded emails. No list catches every
 * disguise; renames are logged with both names.
 */
export function looksLikeBrand(name: string): boolean {
  const words = foldedWords(name);
  return BRAND_NAMES.some((brand) => {
    for (const word of words) {
      for (let i = 0; i + brand.length <= word.length; i += 1) {
        if (readsAs(word.slice(i, i + brand.length), brand)) return true;
      }
    }
    for (let start = 0; start < words.length; start += 1) {
      let joined = '';
      for (let end = start; end < words.length && joined.length < brand.length; end += 1) {
        joined += words[end];
        if (end > start && readsAs(joined, brand)) return true;
      }
    }
    return false;
  });
}
export const BRAND_LOOK_ALIKE_NAME = 'Choose a name that does not look like Kumpas.';

export const organizationIdSchema = z.uuid();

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

/**
 * The public booking page's address, /b/<slug> (ADR-0004 slice 2): lowercase letters and digits
 * in groups joined by single hyphens. The database checks the same shape.
 */
export const organizationSlugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(ORGANIZATION_SLUG_MIN_LENGTH, `Use at least ${ORGANIZATION_SLUG_MIN_LENGTH} characters.`)
  .max(ORGANIZATION_SLUG_MAX_LENGTH, `Use at most ${ORGANIZATION_SLUG_MAX_LENGTH} characters.`)
  .regex(
    /^[a-z0-9]+(-[a-z0-9]+)*$/,
    'Use lowercase letters, digits and single hyphens, without a hyphen at either end.',
  )
  .refine((value) => !RESERVED_ORGANIZATION_SLUGS.has(value), 'This address is reserved.');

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

/**
 * The n-th address to try for `base` when it is taken: n = 1 is `base`, then `base-2`, `base-3`
 * and so on, with `base` shortened to keep within 40 characters.
 */
export function slugCandidate(base: string, n: number): string {
  if (n <= 1) return base;
  const suffix = `-${n}`;
  return `${base.slice(0, ORGANIZATION_SLUG_MAX_LENGTH - suffix.length).replace(/-+$/, '')}${suffix}`;
}

export const organizationSummarySchema = z.object({
  id: organizationIdSchema,
  name: z.string(),
  role: organizationRoleSchema,
});
export type OrganizationSummary = z.infer<typeof organizationSummarySchema>;

/** GET /api/v1/organizations: the signed-in user's organizations, sorted by name. */
export const organizationsResponseSchema = z.object({
  organizations: z.array(organizationSummarySchema),
});
export type OrganizationsResponse = z.infer<typeof organizationsResponseSchema>;

/** Actions a role may take in its organization (ADR-0012). The API decides; clients only display. */
export const organizationActionSchema = z.enum([
  'organization:view',
  'bookings:manage',
  /** Download bookings and guest lists as CSV: guests' details in bulk (owner decision, 2026-12-20). */
  'bookings:export',
  /** Void payments and record refunds (owner decision, 2026-12-06). */
  'payments:adjust',
  'customers:manage',
  'services:manage',
  'settings:manage',
  'members:view',
  'staff:manage',
  'admins:manage',
  'ownership:transfer',
  'billing:manage',
  /** Connect or disconnect the organization's payment gateway account (ADR-0005). */
  'gateway:manage',
  /** See revenue figures in reports (ADR-0016). */
  'revenue:view',
  'organization:delete',
]);
export type OrganizationAction = z.infer<typeof organizationActionSchema>;

/** GET /api/v1/organizations/:organizationId */
export const organizationResponseSchema = z.object({
  organization: z.object({
    id: organizationIdSchema,
    name: z.string(),
    timezone: z.string(),
    /** ISO 4217 code of every amount in the organization (ADR-0004). */
    currency: z.string(),
    /** The public booking page is /b/<slug>; null when it has none (ADR-0004 slice 2). */
    slug: z.string().nullable(),
    /** "Booking page and widget" or "Website" (ADR-0017). */
    plan: organizationPlanSchema,
  }),
  role: organizationRoleSchema,
  /** The signed-in user's own membership, for leaving the organization. */
  membershipId: z.uuid(),
  /** What the signed-in member may do here, for showing navigation and buttons. */
  permissions: z.array(organizationActionSchema),
});
export type OrganizationResponse = z.infer<typeof organizationResponseSchema>;

// Members (ADR-0012 step 2).

/** Roles that can be given to a member. OWNER changes only through an ownership transfer. */
export const assignableRoleSchema = z.enum(['ADMIN', 'STAFF']);
export type AssignableRole = z.infer<typeof assignableRoleSchema>;

export const membershipIdSchema = z.uuid();

/** POST /api/v1/organizations/:organizationId/members */
export const addMemberRequestSchema = z.object({
  email: z
    .string()
    .trim()
    .min(1, 'Enter an email address.')
    .pipe(z.email('Enter a valid email address.'))
    .transform((value) => value.toLowerCase()),
  /** Used only when the person has no AGOVA account yet. */
  name: personNameSchema,
  role: assignableRoleSchema,
});
export type AddMemberRequest = z.infer<typeof addMemberRequestSchema>;

/** PATCH /api/v1/organizations/:organizationId/members/:membershipId */
export const changeMemberRoleRequestSchema = z.object({ role: assignableRoleSchema });
export type ChangeMemberRoleRequest = z.infer<typeof changeMemberRoleRequestSchema>;

export const memberSchema = z.object({
  membershipId: membershipIdSchema,
  userId: z.string(),
  name: z.string(),
  email: z.string(),
  role: organizationRoleSchema,
  /** "invited": has not set a password or connected Google yet. */
  status: z.enum(['active', 'invited']),
  joinedAt: z.iso.datetime({ offset: true }),
  isYou: z.boolean(),
  /** Whether the signed-in member may change this member's role, remove them, or resend. */
  canChangeRole: z.boolean(),
  canRemove: z.boolean(),
  canResendInvitation: z.boolean(),
  /** Whether the signed-in member (the owner) may make this member the owner. */
  canTransferOwnership: z.boolean(),
});
export type Member = z.infer<typeof memberSchema>;

/** GET /api/v1/organizations/:organizationId/members, owner first, then by name. */
export const membersResponseSchema = z.object({ members: z.array(memberSchema) });
export type MembersResponse = z.infer<typeof membersResponseSchema>;

/** POST .../members (201), PATCH .../members/:membershipId (200). */
export const memberResponseSchema = z.object({
  member: memberSchema,
  /** False when the member was added but their email failed to send. */
  emailSent: z.boolean().optional(),
});
export type MemberResponse = z.infer<typeof memberResponseSchema>;

// Ownership transfer (ADR-0012 step 3).

/** POST /api/v1/organizations/:organizationId/ownership */
export const transferOwnershipRequestSchema = z.object({
  /** The member who becomes the owner. The current owner becomes an admin. */
  membershipId: membershipIdSchema,
});
export type TransferOwnershipRequest = z.infer<typeof transferOwnershipRequestSchema>;

export const transferOwnershipResponseSchema = z.object({
  /** False when ownership moved but an email to the new or the former owner failed to send. */
  emailSent: z.boolean(),
});
export type TransferOwnershipResponse = z.infer<typeof transferOwnershipResponseSchema>;
