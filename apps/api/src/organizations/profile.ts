import type { PrismaClient } from '@agova/db';
import {
  BRAND_LOOK_ALIKE_NAME,
  EMPTY_ORGANIZATION_PROFILE,
  looksLikeBrand,
  ORGANIZATION_PROFILE_FIELDS,
  type OrganizationProfile,
  type OrganizationProfileResponse,
  type updateOrganizationProfileRequestSchema,
} from '@agova/validation';
import type { z } from 'zod';
import { DomainError } from '../http';
import type { Actor } from './members';

// A business's public page settings (owner decision, 2026-12-08): contact details, slogan,
// description, location, links and booking policies, edited by the owner and admins
// (settings:manage). The name is the owner's to change; the public address stays the same, so
// links already shared keep working (only the operator changes it).

const profileSelect = Object.fromEntries(
  ORGANIZATION_PROFILE_FIELDS.map((field) => [field, true]),
) as Record<keyof OrganizationProfile, true>;

/** The organization's profile, every field null when it has never been saved. */
export async function loadProfile(
  db: PrismaClient,
  organizationId: string,
): Promise<OrganizationProfile> {
  const row = await db.organizationProfile.findUnique({
    where: { organizationId },
    select: profileSelect,
  });
  return row ?? EMPTY_ORGANIZATION_PROFILE;
}

export async function getOrganizationProfile(
  db: PrismaClient,
  actor: Actor,
): Promise<OrganizationProfileResponse> {
  const { organization } = actor.membership;
  return { name: organization.name, profile: await loadProfile(db, organization.id) };
}

export const NAME_NEEDS_OWNER = 'Only the owner can change the business name.';

/**
 * Saves the whole page settings and the name in one transaction: it replaces every field, so a
 * field left out is cleared. Returns what changed, as field names only, for the log, and the
 * previous name when it changed (a business name is public, and an operator needs it to trace an
 * abusive rename).
 */
export async function updateOrganizationProfile(
  db: PrismaClient,
  actor: Actor,
  input: z.output<typeof updateOrganizationProfileRequestSchema>,
): Promise<OrganizationProfileResponse & { changed: string[]; previousName: string | null }> {
  const { organization, role } = actor.membership;
  const { name, ...profile } = input;
  const renamed = name !== organization.name;
  if (renamed && role !== 'OWNER') throw new DomainError('FORBIDDEN', NAME_NEEDS_OWNER);
  // Only a new name is checked: a name the operator chose stays savable (owner decision,
  // 2026-12-08).
  if (renamed && looksLikeBrand(name)) throw new DomainError('BAD_REQUEST', BRAND_LOOK_ALIKE_NAME);
  return db.$transaction(async (tx) => {
    const before = await tx.organizationProfile.findUnique({
      where: { organizationId: organization.id },
      select: profileSelect,
    });
    if (renamed) {
      // Read the role again under a row lock: ownership may have moved since the request began.
      const [current] = await tx.$queryRaw<{ role: string }[]>`
        SELECT role::text AS role FROM membership
        WHERE "organizationId" = ${organization.id}::uuid AND "userId" = ${actor.userId}
        FOR UPDATE`;
      if (current?.role !== 'OWNER') throw new DomainError('FORBIDDEN', NAME_NEEDS_OWNER);
      await tx.organization.update({ where: { id: organization.id }, data: { name } });
    }
    const saved = await tx.organizationProfile.upsert({
      where: { organizationId: organization.id },
      create: { organizationId: organization.id, ...profile },
      update: profile,
      select: profileSelect,
    });
    const previous = before ?? EMPTY_ORGANIZATION_PROFILE;
    const changed = ORGANIZATION_PROFILE_FIELDS.filter((f) => previous[f] !== saved[f]);
    return {
      name,
      profile: saved,
      changed: renamed ? ['name', ...changed] : changed,
      previousName: renamed ? organization.name : null,
    };
  });
}
