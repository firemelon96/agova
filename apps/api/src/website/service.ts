import { isDeepStrictEqual } from 'node:util';
import type { PrismaClient } from '@agova/db';
import {
  defaultWebsiteContent,
  websiteContentSchema,
  type OrganizationPlan,
  type PublicWebsiteResponse,
  type WebsiteContent,
  type WebsiteResponse,
} from '@agova/validation';
import type { Tx } from '../bookings/bookings';
import { DomainError } from '../http';
import { loadProfile } from '../organizations/profile';

// A business's website from a preset (ADR-0017). Owners and admins (settings:manage) save a draft
// and publish it; staff see it read-only. Only the "Website" plan may save or publish; any plan
// may unpublish. The published copy shows at /b/<slug> while `live` is on and the plan is
// "Website"; the operator command that leaves that plan turns `live` off (decision 7).

export const NEEDS_WEBSITE_PLAN =
  'Your plan does not include a website. Ask the Kumpas team to move you to the Website plan.';
export const NEEDS_ADDRESS =
  'Your business has no public address yet. Ask the Kumpas team to set one.';

interface SiteOrganization {
  id: string;
  name: string;
  slug: string | null;
  plan: OrganizationPlan;
}

const siteSelect = {
  draft: true,
  published: true,
  live: true,
  publishedAt: true,
} as const;

interface SiteRow {
  draft: unknown;
  published: unknown;
  live: boolean;
  publishedAt: Date | null;
}

/**
 * Stored content read back through the schema. Content was checked before it was stored, so a
 * failure means the schema has since changed; the caller decides what to show instead.
 */
function readContent(value: unknown): WebsiteContent | null {
  const parsed = websiteContentSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

function toResponse(
  organization: SiteOrganization,
  draft: WebsiteContent,
  row: SiteRow | null,
): WebsiteResponse {
  const published = row?.published == null ? null : readContent(row.published);
  return {
    plan: organization.plan,
    link: organization.slug === null ? null : `/b/${organization.slug}`,
    draft,
    live: organization.plan === 'WEBSITE' && row?.live === true && published !== null,
    publishedAt: row?.publishedAt?.toISOString() ?? null,
    unpublishedChanges: published === null || !isDeepStrictEqual(published, draft),
  };
}

/** The site for the dashboard: the saved draft, or a first draft made from the public page. */
export async function getWebsite(
  db: PrismaClient,
  organization: SiteOrganization,
): Promise<WebsiteResponse> {
  const row = await db.organizationSite.findUnique({
    where: { organizationId: organization.id },
    select: siteSelect,
  });
  const draft =
    (row && readContent(row.draft)) ??
    defaultWebsiteContent(organization.name, (await loadProfile(db, organization.id)).description);
  return toResponse(organization, draft, row);
}

/**
 * The organization's plan and address, read under a share lock so the operator's changes and a
 * save or publish do not interleave: a business moved off "Website" cannot publish after the move.
 */
async function lockOrganization(
  tx: Tx,
  organizationId: string,
): Promise<{ plan: string; slug: string | null }> {
  const [row] = await tx.$queryRaw<{ plan: string; slug: string | null }[]>`
    SELECT plan::text AS plan, slug FROM organization WHERE id = ${organizationId}::uuid FOR SHARE`;
  return row ?? { plan: '', slug: null };
}

async function requireWebsitePlan(tx: Tx, organizationId: string) {
  const locked = await lockOrganization(tx, organizationId);
  if (locked.plan !== 'WEBSITE') throw new DomainError('FORBIDDEN', NEEDS_WEBSITE_PLAN);
  return locked;
}

/** Saves the draft; the published copy is unchanged. */
export async function saveWebsiteDraft(
  db: PrismaClient,
  organization: SiteOrganization,
  draft: WebsiteContent,
): Promise<WebsiteResponse> {
  const row = await db.$transaction(async (tx) => {
    await requireWebsitePlan(tx, organization.id);
    return tx.organizationSite.upsert({
      where: { organizationId: organization.id },
      create: { organizationId: organization.id, draft },
      update: { draft },
      select: siteSelect,
    });
  });
  return toResponse({ ...organization, plan: 'WEBSITE' }, draft, row);
}

/** Copies the saved draft to the published copy and shows it. */
export async function publishWebsite(
  db: PrismaClient,
  organization: SiteOrganization,
): Promise<WebsiteResponse> {
  const { row, draft, slug } = await db.$transaction(async (tx) => {
    // The address is read under the lock too: the operator may change it meanwhile.
    const locked = await requireWebsitePlan(tx, organization.id);
    if (locked.slug === null) throw new DomainError('CONFLICT', NEEDS_ADDRESS);
    const current = await tx.organizationSite.findUnique({
      where: { organizationId: organization.id },
      select: { draft: true },
    });
    const saved = current && readContent(current.draft);
    if (!saved) throw new DomainError('CONFLICT', 'Save your website before publishing it.');
    const updated = await tx.organizationSite.update({
      where: { organizationId: organization.id },
      data: { published: saved, live: true, publishedAt: new Date() },
      select: siteSelect,
    });
    return { row: updated, draft: saved, slug: locked.slug };
  });
  return toResponse({ ...organization, slug, plan: 'WEBSITE' }, draft, row);
}

/** Takes the site down; both copies are kept. Allowed on any plan. */
export async function unpublishWebsite(
  db: PrismaClient,
  organization: SiteOrganization,
): Promise<WebsiteResponse> {
  await db.organizationSite.updateMany({
    where: { organizationId: organization.id },
    data: { live: false },
  });
  return getWebsite(db, organization);
}

/**
 * The published site for /b/<slug>, or null: unpublished, never published, not on the "Website"
 * plan, or stored content the current schema no longer reads.
 */
export async function getPublicWebsite(
  db: PrismaClient,
  organizationId: string,
): Promise<PublicWebsiteResponse> {
  const row = await db.organizationSite.findFirst({
    where: { organizationId, live: true, organization: { plan: 'WEBSITE' } },
    select: { published: true, publishedAt: true },
  });
  const content = row?.published == null ? null : readContent(row.published);
  if (!row?.publishedAt || !content) return { website: null };
  return { website: { content, publishedAt: row.publishedAt.toISOString() } };
}
