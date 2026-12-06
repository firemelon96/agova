import { z } from 'zod';

// Organizations and memberships (ADR-0002, ADR-0012). Shape only: who may see or change what is
// decided by the API.

/** Roles at launch (ADR-0012). */
export const organizationRoleSchema = z.enum(['OWNER', 'ADMIN', 'STAFF']);
export type OrganizationRole = z.infer<typeof organizationRoleSchema>;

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

export const organizationNameSchema = z
  .string()
  .trim()
  .min(1, 'Enter the organization name.')
  .max(200, 'Use at most 200 characters.');

export const organizationIdSchema = z.uuid();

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

/** GET /api/v1/organizations/:organizationId */
export const organizationResponseSchema = z.object({
  organization: z.object({
    id: organizationIdSchema,
    name: z.string(),
    timezone: z.string(),
  }),
  role: organizationRoleSchema,
});
export type OrganizationResponse = z.infer<typeof organizationResponseSchema>;
