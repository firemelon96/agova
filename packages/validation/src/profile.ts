import { z } from 'zod';
import { looksLikeBrand, organizationNameSchema } from './organizations';
import { multiLineText, oneLineText } from './services';

// A business's public page settings (owner decision, 2026-12-08): contact details, slogan,
// description, location, links and booking policies. Edited by the owner and admins; the name
// only by the owner. Every field is optional: empty means not shown, and is stored as null.

export const PROFILE_PHONE_MAX_LENGTH = 30;
export const PROFILE_EMAIL_MAX_LENGTH = 254;
export const PROFILE_SLOGAN_MAX_LENGTH = 120;
export const PROFILE_DESCRIPTION_MAX_LENGTH = 2000;
export const PROFILE_ADDRESS_MAX_LENGTH = 300;
export const PROFILE_URL_MAX_LENGTH = 500;
export const PROFILE_POLICY_MAX_LENGTH = 2000;
export const PROFILE_WHAT_TO_BRING_MAX_LENGTH = 1000;

const PHONE = /^\+?\d[\d ()-]*$/;

const phoneSchema = z
  .string()
  .trim()
  .max(PROFILE_PHONE_MAX_LENGTH, `Use at most ${PROFILE_PHONE_MAX_LENGTH} characters.`)
  .regex(PHONE, 'Use digits, spaces, +, ( ) and - only.')
  .refine((value) => {
    const digits = value.replace(/\D/g, '').length;
    return digits >= 7 && digits <= 15;
  }, 'Use 7 to 15 digits.');

// Guests read these on Kumpas's pages and emails: an address or site that looks like Kumpas's
// would pass for it (security review, 2026-12-08; the name rule of ADR-0012, ADR-0013).
const NOT_OURS = 'Use your own address, not one that looks like Kumpas.';

const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(PROFILE_EMAIL_MAX_LENGTH, `Use at most ${PROFILE_EMAIL_MAX_LENGTH} characters.`)
  .pipe(z.email('Enter a valid email address.'))
  .refine((value) => !looksLikeBrand(value.slice(value.lastIndexOf('@') + 1)), NOT_OURS);

const hostIn = (hosts: readonly string[]) => (url: URL) => hosts.includes(url.hostname);

/** Google Maps: a share link (maps.app.goo.gl) or a google.com / google.com.ph maps page. */
function isMapsLink(url: URL): boolean {
  const host = url.hostname;
  if (host === 'maps.app.goo.gl' || host === 'maps.google.com') return true;
  // goo.gl short links (other than maps.app.goo.gl) stopped working in 2025: not accepted.
  const mapsPath = url.pathname === '/maps' || url.pathname.startsWith('/maps/');
  return (
    ['google.com', 'www.google.com', 'google.com.ph', 'www.google.com.ph'].includes(host) &&
    mapsPath
  );
}

/** Facebook's pages that send the visitor on to another site (security review, 2026-12-08). */
function isFacebookRedirect(url: URL): boolean {
  const path = url.pathname.toLowerCase();
  return path === '/l.php' || path.startsWith('/flx/') || path === '/flx';
}

// A public website's host: named labels with a letter top-level domain (or an xn-- one), so no IP
// addresses, single names like localhost, or trailing dots (security review, 2026-12-08).
const WEBSITE_HOST = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/;

/**
 * `new URL` without throwing. Not `URL.parse`: these schemas run in the browser too, and
 * URL.parse needs Chrome 126 or Safari 18.
 */
function parseUrl(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

/**
 * An https link the public page shows to guests: no spaces, invisible characters or backslashes
 * (URL parsing would drop or reinterpret them quietly, and other link readers may disagree on the
 * host), no user name, password or port, and on the expected site. Stored in the parsed, normal
 * form, so what was checked is exactly what guests get (security review, 2026-12-08).
 */
function httpsLink(isAllowed: (url: URL) => boolean, wrongSite: string) {
  return z
    .string()
    .trim()
    .max(PROFILE_URL_MAX_LENGTH, `Use at most ${PROFILE_URL_MAX_LENGTH} characters.`)
    .refine((value) => !/[\s\p{Cc}\p{Cf}\\]/u.test(value), 'Remove spaces from the link.')
    .refine(
      (value) => /^https:\/\//i.test(value) && parseUrl(value)?.protocol === 'https:',
      'Use a link starting with https://',
    )
    .refine((value) => {
      const url = parseUrl(value);
      return (
        url !== null &&
        url.username === '' &&
        url.password === '' &&
        url.port === '' &&
        isAllowed(url)
      );
    }, wrongSite)
    .transform((value) => new URL(value).href)
    .pipe(
      z.string().max(PROFILE_URL_MAX_LENGTH, `Use at most ${PROFILE_URL_MAX_LENGTH} characters.`),
    );
}

/** Empty or blank becomes null (not shown); anything else must pass `schema`. */
function optional<T extends z.ZodType<string, string>>(schema: T) {
  return z.preprocess(
    (value) =>
      value === undefined || (typeof value === 'string' && value.trim() === '') ? null : value,
    schema.nullable(),
  );
}

export const organizationProfileFieldsSchema = z
  .object({
    contactPhone: optional(phoneSchema),
    contactEmail: optional(emailSchema),
    slogan: optional(oneLineText(PROFILE_SLOGAN_MAX_LENGTH)),
    description: optional(multiLineText(PROFILE_DESCRIPTION_MAX_LENGTH)),
    address: optional(oneLineText(PROFILE_ADDRESS_MAX_LENGTH)),
    mapsUrl: optional(httpsLink(isMapsLink, 'Use a Google Maps link.')),
    facebookUrl: optional(
      httpsLink(
        (url) =>
          hostIn([
            'facebook.com',
            'www.facebook.com',
            'm.facebook.com',
            'web.facebook.com',
            'fb.com',
          ])(url) && !isFacebookRedirect(url),
        'Use a facebook.com link.',
      ),
    ),
    instagramUrl: optional(
      httpsLink(hostIn(['instagram.com', 'www.instagram.com']), 'Use an instagram.com link.'),
    ),
    websiteUrl: optional(
      httpsLink(
        (url) => WEBSITE_HOST.test(url.hostname) && !looksLikeBrand(url.hostname),
        'Use a website address, like https://example.com',
      ),
    ),
    whatsappPhone: optional(phoneSchema),
    viberPhone: optional(phoneSchema),
    cancellationPolicy: optional(multiLineText(PROFILE_POLICY_MAX_LENGTH)),
    whatToBring: optional(multiLineText(PROFILE_WHAT_TO_BRING_MAX_LENGTH)),
  })
  .strict();

/** The profile as stored and shown: every field, null when not set. */
export const organizationProfileSchema = z.object({
  contactPhone: z.string().nullable(),
  contactEmail: z.string().nullable(),
  slogan: z.string().nullable(),
  description: z.string().nullable(),
  address: z.string().nullable(),
  mapsUrl: z.string().nullable(),
  facebookUrl: z.string().nullable(),
  instagramUrl: z.string().nullable(),
  websiteUrl: z.string().nullable(),
  whatsappPhone: z.string().nullable(),
  viberPhone: z.string().nullable(),
  cancellationPolicy: z.string().nullable(),
  whatToBring: z.string().nullable(),
});
export type OrganizationProfile = z.infer<typeof organizationProfileSchema>;

export const ORGANIZATION_PROFILE_FIELDS = Object.keys(
  organizationProfileSchema.shape,
) as (keyof OrganizationProfile)[];

/** A profile with nothing set. */
export const EMPTY_ORGANIZATION_PROFILE: OrganizationProfile = Object.fromEntries(
  ORGANIZATION_PROFILE_FIELDS.map((field) => [field, null]),
) as OrganizationProfile;

/**
 * PUT /api/v1/organizations/:organizationId/profile: the whole page settings at once, with the
 * business name. A changed name needs the owner.
 */
export const updateOrganizationProfileRequestSchema = organizationProfileFieldsSchema
  .extend({ name: organizationNameSchema })
  .strict();
export type UpdateOrganizationProfileRequest = z.input<
  typeof updateOrganizationProfileRequestSchema
>;

/** GET and PUT /api/v1/organizations/:organizationId/profile */
export const organizationProfileResponseSchema = z.object({
  name: z.string(),
  profile: organizationProfileSchema,
});
export type OrganizationProfileResponse = z.infer<typeof organizationProfileResponseSchema>;

/** The settings form's values: every field as typed, empty when not set. */
export type OrganizationProfileFormValues = { name: string } & Record<
  keyof OrganizationProfile,
  string
>;

/** The form's starting values from the saved settings. */
export function profileToFormValues(
  name: string,
  profile: OrganizationProfile,
): OrganizationProfileFormValues {
  return {
    name,
    ...(Object.fromEntries(
      ORGANIZATION_PROFILE_FIELDS.map((field) => [field, profile[field] ?? '']),
    ) as Record<keyof OrganizationProfile, string>),
  };
}

/**
 * The settings form's schema: the request schema itself, typed for a form whose fields are all
 * strings. The request schema accepts any input (blank becomes null), so this narrows only the
 * type, never the checks.
 */
export const organizationProfileFormSchema =
  updateOrganizationProfileRequestSchema as unknown as z.ZodType<
    z.output<typeof updateOrganizationProfileRequestSchema>,
    OrganizationProfileFormValues
  >;
