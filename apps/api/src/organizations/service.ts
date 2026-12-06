import type { PrismaClient } from '@agova/db';
import type { OrganizationRole, OrganizationSummary } from '@agova/validation';

export interface NewOrganization {
  name: string;
  timezone: string;
  /** ISO 4217; the database default (PHP) when omitted. */
  currency?: string;
  ownerUserId: string;
}

export interface CreatedOrganization {
  id: string;
  name: string;
  timezone: string;
  currency: string;
}

/**
 * Creates an organization and its owner's membership in one write (ADR-0012). Only the operator
 * command calls this: there is no self-service organization creation in the pilot.
 */
export async function createOrganization(
  db: PrismaClient,
  { name, timezone, currency, ownerUserId }: NewOrganization,
): Promise<CreatedOrganization> {
  return db.organization.create({
    data: {
      name,
      timezone,
      ...(currency ? { currency } : {}),
      memberships: { create: { userId: ownerUserId, role: 'OWNER' } },
    },
    select: { id: true, name: true, timezone: true, currency: true },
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
      organization: { select: { id: true, name: true, timezone: true, currency: true } },
    },
  });
}
