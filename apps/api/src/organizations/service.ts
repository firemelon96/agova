import type { PrismaClient } from '@agova/db';
import {
  slugCandidate,
  slugFromName,
  type OrganizationPlan,
  type OrganizationRole,
  type OrganizationSummary,
} from '@agova/validation';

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
  /** "Booking page and widget" or "Website" (ADR-0017). */
  plan: OrganizationPlan;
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
      select: { id: true, name: true, timezone: true, currency: true, slug: true, plan: true },
    });
  } catch (err) {
    if (slug && isSlugUniqueViolation(err)) throw new SlugTakenError(slug);
    throw err;
  }
}

const SLUG_BATCH = 20;
const SLUG_BATCHES_MAX = 50;

/**
 * The first free address made from the organization's name: `base`, then `base-2`, `base-3` and
 * so on (owner decision, 2026-12-07). Another organization can still take it before it is
 * saved; the caller tries again on SlugTakenError.
 */
export async function availableSlug(db: PrismaClient, name: string): Promise<string> {
  const base = slugFromName(name);
  for (let batch = 0; batch < SLUG_BATCHES_MAX; batch++) {
    const candidates = Array.from({ length: SLUG_BATCH }, (_, i) =>
      slugCandidate(base, batch * SLUG_BATCH + i + 1),
    );
    const rows = await db.organization.findMany({
      where: { slug: { in: candidates } },
      select: { slug: true },
    });
    const taken = new Set(rows.map((row) => row.slug));
    const free = candidates.find((candidate) => !taken.has(candidate));
    if (free) return free;
  }
  throw new Error(`No free address for "${base}"; give one with --slug.`);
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

/**
 * Sets an organization's plan (ADR-0017). Only the operator command calls this: plans are
 * switched by the Kumpas team, and nothing is billed. Moving off WEBSITE takes a published
 * website down at once, since the public page shows it only on that plan; its draft is kept.
 * Returns null when there is no such organization.
 */
export async function setOrganizationPlan(
  db: PrismaClient,
  organizationId: string,
  plan: OrganizationPlan,
): Promise<{ id: string; name: string; plan: OrganizationPlan } | null> {
  // Leaving "Website" takes the published site down at once and keeps both copies (ADR-0017
  // decision 7); moving back does not show it again until it is published.
  return db.$transaction(async (tx) => {
    const updated = await tx.organization.updateMany({
      where: { id: organizationId },
      data: { plan },
    });
    if (updated.count === 0) return null;
    if (plan !== 'WEBSITE') {
      await tx.organizationSite.updateMany({ where: { organizationId }, data: { live: false } });
    }
    return tx.organization.findUnique({
      where: { id: organizationId },
      select: { id: true, name: true, plan: true },
    });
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
        select: { id: true, name: true, timezone: true, currency: true, slug: true, plan: true },
      },
    },
  });
}

/**
 * Sets how many drafts and published services the business may have (owner decision 2026-12-19;
 * operator command only). Services it already has above a lower limit stay; it adds none until it
 * is under the limit again. Null when no organization has this id.
 */
export async function setOrganizationServiceLimit(
  db: PrismaClient,
  organizationId: string,
  serviceLimit: number,
): Promise<{ name: string; serviceLimit: number; activeServices: number } | null> {
  const updated = await db.organization.updateMany({
    where: { id: organizationId },
    data: { serviceLimit },
  });
  if (updated.count === 0) return null;
  const [organization, activeServices] = await Promise.all([
    db.organization.findUniqueOrThrow({
      where: { id: organizationId },
      select: { name: true, serviceLimit: true },
    }),
    db.service.count({ where: { organizationId, status: { not: 'ARCHIVED' } } }),
  ]);
  return { ...organization, activeServices };
}
