import type { PrismaClient } from '@agova/db';
import type { OrganizationRole, OrganizationSummary } from '@agova/validation';

export interface NewOrganization {
  name: string;
  timezone: string;
  /** ISO 4217; the database default (PHP) when omitted. */
  currency?: string;
  /** The public booking page's address (ADR-0004 slice 2); none when omitted. */
  slug?: string;
  ownerUserId: string;
}

/** Another organization already uses the slug. */
export class SlugTakenError extends Error {
  constructor(slug: string) {
    super(`Another organization already uses the address "${slug}".`);
    this.name = 'SlugTakenError';
  }
}

function isSlugUniqueViolation(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    err.code === 'P2002' &&
    JSON.stringify((err as { meta?: unknown }).meta ?? {}).includes('slug')
  );
}

export interface CreatedOrganization {
  id: string;
  name: string;
  timezone: string;
  currency: string;
  /** The public booking page's address (ADR-0004 slice 2), or null when it has none. */
  slug: string | null;
}

/**
 * Creates an organization and its owner's membership in one write (ADR-0012). Only the operator
 * command calls this: there is no self-service organization creation in the pilot.
 */
export async function createOrganization(
  db: PrismaClient,
  { name, timezone, currency, slug, ownerUserId }: NewOrganization,
): Promise<CreatedOrganization> {
  try {
    return await db.organization.create({
      data: {
        name,
        timezone,
        ...(currency ? { currency } : {}),
        ...(slug ? { slug } : {}),
        memberships: { create: { userId: ownerUserId, role: 'OWNER' } },
      },
      select: { id: true, name: true, timezone: true, currency: true, slug: true },
    });
  } catch (err) {
    if (slug && isSlugUniqueViolation(err)) throw new SlugTakenError(slug);
    throw err;
  }
}

/**
 * Gives an organization its public booking page's address, or takes it away with null
 * (ADR-0004 slice 2). Only the operator command calls this. Old links stop working at once.
 * Returns null when there is no such organization.
 */
export async function setOrganizationSlug(
  db: PrismaClient,
  organizationId: string,
  slug: string | null,
): Promise<{ id: string; name: string; slug: string | null } | null> {
  try {
    const updated = await db.organization.updateMany({
      where: { id: organizationId },
      data: { slug },
    });
    if (updated.count === 0) return null;
  } catch (err) {
    if (slug && isSlugUniqueViolation(err)) throw new SlugTakenError(slug);
    throw err;
  }
  return db.organization.findUnique({
    where: { id: organizationId },
    select: { id: true, name: true, slug: true },
  });
}

/** The user's organizations and their role in each, sorted by name. */
export async function listOrganizations(
  db: PrismaClient,
  userId: string,
): Promise<OrganizationSummary[]> {
  const memberships = await db.membership.findMany({
    where: { userId },
    select: { role: true, organization: { select: { id: true, name: true } } },
    orderBy: [{ organization: { name: 'asc' } }, { organizationId: 'asc' }],
  });
  return memberships.map(({ role, organization }) => ({ ...organization, role }));
}

export interface MembershipWithOrganization {
  id: string;
  role: OrganizationRole;
  organization: CreatedOrganization;
}

/** The user's membership in the organization, or null when they are not a member. */
export async function findMembership(
  db: PrismaClient,
  organizationId: string,
  userId: string,
): Promise<MembershipWithOrganization | null> {
  return db.membership.findUnique({
    where: { organizationId_userId: { organizationId, userId } },
    select: {
      id: true,
      role: true,
      organization: {
        select: { id: true, name: true, timezone: true, currency: true, slug: true },
      },
    },
  });
}
