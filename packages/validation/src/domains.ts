import { z } from 'zod';

// A business's own domain (ADR-0017 decision 8): the shared contract of the Website page's
// "Domain" tab, and how a domain name is read.

/** Leaves room for "_kumpas." and "www." in front, within DNS's 253 characters. */
export const DOMAIN_MAX_LENGTH = 240;

const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const TOP_LEVEL = /^(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/;

/** Second-level names that country registries sell under, as in example.com.ph. */
const REGISTRY_LABELS: ReadonlySet<string> = new Set([
  'ac',
  'co',
  'com',
  'edu',
  'gov',
  'mil',
  'net',
  'ngo',
  'or',
  'org',
]);

/** How many labels the registry's own ending has: 2 for .com.ph, 1 for .com or .ph. */
function endingLabels(labels: readonly string[]): number {
  const [second, top] = labels.slice(-2);
  return top?.length === 2 && second !== undefined && REGISTRY_LABELS.has(second) ? 2 : 1;
}

/**
 * The part of a name in front of the domain its owner bought: "" for elnidotours.com or
 * elnidotours.com.ph, "book" for book.elnidotours.com. A few country endings outside the list
 * above are read as a part of a domain: such a domain works, only without www.
 */
export function domainPrefix(hostname: string): string {
  const labels = hostname.split('.');
  return labels.slice(0, Math.max(0, labels.length - endingLabels(labels) - 1)).join('.');
}

/**
 * A domain as the owner types it: "https://", "www.", a final slash and capitals are dropped.
 * Kumpas adds www itself, so www.example.com and example.com are the same domain.
 */
export const domainNameSchema = z
  .string()
  .trim()
  .min(1, 'Enter your domain')
  .max(300, 'This domain is too long')
  .transform((value) =>
    value
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/\/$/, '')
      .replace(/\.$/, '')
      .replace(/^www\./, ''),
  )
  .pipe(
    z
      .string()
      .max(DOMAIN_MAX_LENGTH, 'This domain is too long')
      .refine((value) => {
        const labels = value.split('.');
        return (
          // One www. was dropped above: a second is a slip, and never a name Kumpas serves.
          labels[0] !== 'www' &&
          labels.length > endingLabels(labels) &&
          labels.every((label) => LABEL.test(label)) &&
          TOP_LEVEL.test(labels.at(-1) ?? '')
        );
      }, 'Enter a domain such as yourbusiness.com'),
  );

/** POST /api/v1/organizations/:organizationId/domain */
export const addDomainRequestSchema = z.object({ domain: domainNameSchema });
export type AddDomainRequest = z.infer<typeof addDomainRequestSchema>;

/** PUT /api/v1/organizations/:organizationId/domain/main-address */
export const setMainAddressRequestSchema = z.object({ useWww: z.boolean() });
export type SetMainAddressRequest = z.infer<typeof setMainAddressRequestSchema>;

export const domainStatusSchema = z.enum(['PENDING', 'VERIFIED', 'LIVE', 'OFF']);
export type DomainStatus = z.infer<typeof domainStatusSchema>;

/** OWNERSHIP proves the domain is the business's; ADDRESS and WWW send guests to Kumpas. */
export const domainRecordPurposeSchema = z.enum(['OWNERSHIP', 'ADDRESS', 'WWW']);
export type DomainRecordPurpose = z.infer<typeof domainRecordPurposeSchema>;

export const domainRecordStatusSchema = z.enum([
  'UNCHECKED',
  'OK',
  'MISSING',
  'WRONG',
  /** The right address, and an IPv6 (AAAA) one that sends some guests elsewhere. */
  'EXTRA_IPV6',
  /** DNS did not answer: nothing is known, so nothing changes. */
  'UNKNOWN',
]);
export type DomainRecordStatus = z.infer<typeof domainRecordStatusSchema>;

export const domainRecordSchema = z.object({
  purpose: domainRecordPurposeSchema,
  type: z.enum(['TXT', 'A', 'CNAME']),
  /** As most domain sellers want it: "@" for the domain itself. */
  name: z.string(),
  /** The whole name, for the sellers that want that. */
  fullName: z.string(),
  value: z.string(),
  status: domainRecordStatusSchema,
  /** What DNS has now, when that is wrong. */
  found: z.array(z.string()),
});
export type DomainRecord = z.infer<typeof domainRecordSchema>;

/** GET /api/v1/organizations/:organizationId/domain, and the answer to every change. */
export const domainResponseSchema = z.object({
  /** False where the server has no address set for domains: none can be added. */
  available: z.boolean(),
  domain: z
    .object({
      hostname: z.string(),
      /** The address guests are sent to: the hostname, or www in front of it. */
      mainHost: z.string(),
      withWww: z.boolean(),
      useWww: z.boolean(),
      status: domainStatusSchema,
      records: z.array(domainRecordSchema),
      lastCheckedAt: z.iso.datetime().nullable(),
      /** Since when it has not pointed to Kumpas; null unless OFF. */
      offAt: z.iso.datetime().nullable(),
    })
    .nullable(),
});
export type DomainResponse = z.infer<typeof domainResponseSchema>;

/**
 * GET /api/v1/public/domains/:host: whose pages an address shows. Only live domains are found.
 */
export const publicDomainResponseSchema = z.object({
  slug: z.string(),
  /** The address guests are sent to: the hostname, or www in front of it. */
  mainHost: z.string(),
  /** False off the Website plan: guests are sent to the business's page on Kumpas. */
  onPlan: z.boolean(),
});
export type PublicDomainResponse = z.infer<typeof publicDomainResponseSchema>;
