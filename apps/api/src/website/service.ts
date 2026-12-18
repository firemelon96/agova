import { isDeepStrictEqual } from 'node:util';
import type { PrismaClient } from '@agova/db';
import {
  defaultWebsiteContent,
  NO_WEBSITE_IMAGES,
  websiteContentSchema,
  type OrganizationPlan,
  type PublicWebsiteResponse,
  type WebsiteContent,
  type WebsiteImages,
  type WebsiteImageSlot,
  type WebsiteResponse,
} from '@agova/validation';
import type { Tx } from '../bookings/bookings';
import { DomainError } from '../http';
import { discardImage, storeImage, toImage } from '../media/photos';
import type { ImageStorage } from '../media/storage';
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

// The website's pictures (ADR-0018 decision 8). Rows in site_image name, for each copy and slot,
// one of the business's own images (a composite foreign key). Uploading or removing changes the
// draft; publishing copies the draft's rows. An image goes once neither copy uses it.

const SLOTS = {
  logo: 'LOGO',
  cover: 'COVER',
  about: 'ABOUT',
} as const satisfies Record<WebsiteImageSlot, string>;
type DbSlot = (typeof SLOTS)[WebsiteImageSlot];
type Copy = 'DRAFT' | 'PUBLISHED';

interface SiteImageRow {
  copy: Copy;
  slot: DbSlot;
  image: { id: string; key: string; width: number; height: number };
}

async function siteImageRows(db: Tx | PrismaClient, organizationId: string, copy?: Copy) {
  const rows: SiteImageRow[] = await db.siteImage.findMany({
    where: { organizationId, ...(copy ? { copy } : {}) },
    select: {
      copy: true,
      slot: true,
      image: { select: { id: true, key: true, width: true, height: true } },
    },
  });
  return rows;
}

/** One copy's pictures. Without storage there is nowhere to show them from: none. */
function imagesOf(
  rows: readonly SiteImageRow[],
  copy: Copy,
  storage: ImageStorage | null,
): WebsiteImages {
  if (!storage) return NO_WEBSITE_IMAGES;
  const find = (slot: DbSlot) => {
    const row = rows.find((candidate) => candidate.copy === copy && candidate.slot === slot);
    return row ? toImage(storage, row.image) : null;
  };
  return { logo: find('LOGO'), cover: find('COVER'), about: find('ABOUT') };
}

/** Whether both copies have the same image in every slot. */
function samePictures(rows: readonly SiteImageRow[]): boolean {
  return Object.values(SLOTS).every((slot) => {
    const of = (copy: Copy) =>
      rows.find((row) => row.copy === copy && row.slot === slot)?.image.id ?? null;
    return of('DRAFT') === of('PUBLISHED');
  });
}

function toResponse(
  organization: SiteOrganization,
  draft: WebsiteContent,
  row: SiteRow | null,
  images: readonly SiteImageRow[],
  storage: ImageStorage | null,
): WebsiteResponse {
  const published = row?.published == null ? null : readContent(row.published);
  const live = organization.plan === 'WEBSITE' && row?.live === true && published !== null;
  return {
    plan: organization.plan,
    link: organization.slug === null ? null : `/b/${organization.slug}`,
    draft,
    draftImages: imagesOf(images, 'DRAFT', storage),
    live,
    liveLogo: live ? imagesOf(images, 'PUBLISHED', storage).logo : null,
    publishedAt: row?.publishedAt?.toISOString() ?? null,
    unpublishedChanges:
      published === null || !isDeepStrictEqual(published, draft) || !samePictures(images),
  };
}

/** The site for the dashboard: the saved draft, or a first draft made from the public page. */
export async function getWebsite(
  db: PrismaClient,
  storage: ImageStorage | null,
  organization: SiteOrganization,
): Promise<WebsiteResponse> {
  const row = await db.organizationSite.findUnique({
    where: { organizationId: organization.id },
    select: siteSelect,
  });
  const draft =
    (row && readContent(row.draft)) ??
    defaultWebsiteContent(organization.name, (await loadProfile(db, organization.id)).description);
  const images = await siteImageRows(db, organization.id);
  return toResponse(organization, draft, row, images, storage);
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

/** One change to a site's pictures at a time: uploads, removals and publishing never interleave. */
async function lockSitePictures(tx: Tx, organizationId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`site-images:${organizationId}`}, 0))`;
}

/** Refuses, before an upload is read, a business not on the "Website" plan. Checked again under the lock. */
export function requireWebsitePlanNow(organization: SiteOrganization): void {
  if (organization.plan !== 'WEBSITE') throw new DomainError('FORBIDDEN', NEEDS_WEBSITE_PLAN);
}

type Log = { warn: (fields: object, message: string) => void };

/** Deletes images no copy uses any more; a failure leaves the image for the sweep. */
async function discardUnused(
  db: PrismaClient,
  storage: ImageStorage,
  organizationId: string,
  images: readonly { id: string; key: string }[],
  log: Log,
): Promise<void> {
  for (const image of images) {
    try {
      await discardImage(db, storage, image);
    } catch (err) {
      log.warn(
        { event: 'image.delete_deferred', organizationId, imageId: image.id, err },
        'Image left for the sweep',
      );
    }
  }
}

/**
 * Puts an uploaded picture into the draft's slot, replacing what was there (ADR-0018 decision 8).
 * The clean copy is stored first, then attached under the site's lock, with the plan checked
 * again. The picture it replaces is deleted, unless the published copy still shows it: then it
 * goes when a publish stops using it. If attaching fails, the new image is removed again.
 */
export async function setDraftImage(
  db: PrismaClient,
  storage: ImageStorage,
  organization: SiteOrganization,
  context: { slot: WebsiteImageSlot; uploadedById: string; log: Log },
  upload: Uint8Array,
): Promise<WebsiteResponse> {
  const organizationId = organization.id;
  const slot = SLOTS[context.slot];
  const image = await storeImage(
    db,
    storage,
    { organizationId, uploadedById: context.uploadedById },
    upload,
  );
  let replaced: { id: string; key: string } | null;
  try {
    replaced = await db.$transaction(async (tx) => {
      await requireWebsitePlan(tx, organizationId);
      await lockSitePictures(tx, organizationId);
      const rows = await siteImageRows(tx, organizationId);
      const before = rows.find((row) => row.copy === 'DRAFT' && row.slot === slot)?.image ?? null;
      await tx.siteImage.upsert({
        where: { organizationId_copy_slot: { organizationId, copy: 'DRAFT', slot } },
        create: { organizationId, copy: 'DRAFT', slot, imageId: image.id },
        update: { imageId: image.id },
      });
      const stillPublished = rows.some(
        (row) => row.copy === 'PUBLISHED' && row.image.id === before?.id,
      );
      return before && !stillPublished ? before : null;
    });
  } catch (err) {
    await discardImage(db, storage, image).catch(() => undefined);
    throw err;
  }
  if (replaced) await discardUnused(db, storage, organizationId, [replaced], context.log);
  return getWebsite(db, storage, { ...organization, plan: 'WEBSITE' });
}

/**
 * Takes the picture out of the draft's slot; nothing there is not an error. On the "Website" plan
 * the published copy is untouched: the image is deleted unless that copy still shows it, and the
 * next publish deletes it otherwise. Off that plan the site is down (decision 7), so the picture
 * leaves both copies and is deleted now: a business can always take its pictures away (owner
 * decision, 2026-12-13).
 */
export async function removeDraftImage(
  db: PrismaClient,
  storage: ImageStorage,
  organization: SiteOrganization,
  context: { slot: WebsiteImageSlot; log: Log },
): Promise<WebsiteResponse> {
  const organizationId = organization.id;
  const slot = SLOTS[context.slot];
  const { plan, unused } = await db.$transaction(async (tx) => {
    const locked = await lockOrganization(tx, organizationId);
    await lockSitePictures(tx, organizationId);
    const copies: Copy[] = locked.plan === 'WEBSITE' ? ['DRAFT'] : ['DRAFT', 'PUBLISHED'];
    const rows = await siteImageRows(tx, organizationId);
    const leaving = rows.filter((row) => row.slot === slot && copies.includes(row.copy));
    await tx.siteImage.deleteMany({ where: { organizationId, slot, copy: { in: copies } } });
    const staying = rows.filter((row) => !leaving.includes(row));
    const unused = leaving
      .map((row) => row.image)
      .filter(
        (image, index, all) =>
          all.findIndex((other) => other.id === image.id) === index &&
          !staying.some((row) => row.image.id === image.id),
      );
    return { plan: locked.plan as OrganizationPlan, unused };
  });
  await discardUnused(db, storage, organizationId, unused, context.log);
  return getWebsite(db, storage, { ...organization, plan });
}

/** Saves the draft; the published copy is unchanged. */
export async function saveWebsiteDraft(
  db: PrismaClient,
  storage: ImageStorage | null,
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
  const images = await siteImageRows(db, organization.id);
  return toResponse({ ...organization, plan: 'WEBSITE' }, draft, row, images, storage);
}

/**
 * Copies the saved draft, its text and its pictures, to the published copy and shows it. Pictures
 * the published copy showed and the draft no longer has are deleted after the change is saved.
 */
export async function publishWebsite(
  db: PrismaClient,
  storage: ImageStorage | null,
  organization: SiteOrganization,
  log: Log,
): Promise<WebsiteResponse> {
  const { row, draft, slug, unused } = await db.$transaction(async (tx) => {
    // The address is read under the lock too: the operator may change it meanwhile.
    const locked = await requireWebsitePlan(tx, organization.id);
    if (locked.slug === null) throw new DomainError('CONFLICT', NEEDS_ADDRESS);
    await lockSitePictures(tx, organization.id);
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
    const pictures = await siteImageRows(tx, organization.id);
    const drafted = pictures.filter((picture) => picture.copy === 'DRAFT');
    await tx.siteImage.deleteMany({
      where: { organizationId: organization.id, copy: 'PUBLISHED' },
    });
    if (drafted.length > 0) {
      await tx.siteImage.createMany({
        data: drafted.map((picture) => ({
          organizationId: organization.id,
          copy: 'PUBLISHED' as const,
          slot: picture.slot,
          imageId: picture.image.id,
        })),
      });
    }
    const unused = pictures
      .filter((picture) => picture.copy === 'PUBLISHED')
      .map((picture) => picture.image)
      .filter((image) => !drafted.some((picture) => picture.image.id === image.id));
    return { row: updated, draft: saved, slug: locked.slug, unused };
  });
  // Without storage nothing can be deleted now: the sweep deletes these once storage is back.
  if (storage) await discardUnused(db, storage, organization.id, unused, log);
  const images = await siteImageRows(db, organization.id);
  return toResponse({ ...organization, slug, plan: 'WEBSITE' }, draft, row, images, storage);
}

/** Takes the site down; both copies are kept. Allowed on any plan. */
export async function unpublishWebsite(
  db: PrismaClient,
  storage: ImageStorage | null,
  organization: SiteOrganization,
): Promise<WebsiteResponse> {
  await db.organizationSite.updateMany({
    where: { organizationId: organization.id },
    data: { live: false },
  });
  return getWebsite(db, storage, organization);
}

/**
 * The published site for /b/<slug>, or null: unpublished, never published, not on the "Website"
 * plan, or stored content the current schema no longer reads.
 */
export async function getPublicWebsite(
  db: PrismaClient,
  storage: ImageStorage | null,
  organizationId: string,
): Promise<PublicWebsiteResponse> {
  const row = await db.organizationSite.findFirst({
    where: { organizationId, live: true, organization: { plan: 'WEBSITE' } },
    select: { published: true, publishedAt: true },
  });
  const content = row?.published == null ? null : readContent(row.published);
  if (!row?.publishedAt || !content) return { website: null };
  const images = imagesOf(
    await siteImageRows(db, organizationId, 'PUBLISHED'),
    'PUBLISHED',
    storage,
  );
  return { website: { content, images, publishedAt: row.publishedAt.toISOString() } };
}
