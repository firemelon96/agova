import { randomUUID } from 'node:crypto';
import { createCredentialUser } from '@agova/auth';
import {
  defaultWebsiteContent,
  errorResponseSchema,
  publicWebsiteResponseSchema,
  websiteResponseSchema,
  type WebsiteImageSlot,
} from '@agova/validation';
import sharp from 'sharp';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { NOT_A_PHOTO } from '../../src/media/images';
import { discardImage, IMAGE_IN_USE, sweepUnusedImages } from '../../src/media/photos';
import { UPLOADS_OFF } from '../../src/media/routes';
import { createMemoryImageStorage } from '../../src/media/storage';
import { createOrganization, setOrganizationPlan } from '../../src/organizations/service';
import { NEEDS_WEBSITE_PLAN } from '../../src/website/service';
import { buildTestApp, MEDIA_ORIGIN, nextClientIp, WEB_ORIGIN } from '../helpers';
import { integrationDb } from './db';

// The website's logo, cover and about photo (ADR-0018 decision 8) against real PostgreSQL.
//   Org A (Website plan): owner, admin, staff.   Org B (Booking page plan): ownerB.
//   outsider: no organization.
const db = integrationDb();
const storage = createMemoryImageStorage(MEDIA_ORIGIN);
const { app, auth } = buildTestApp({ db, imageStorage: storage });
const tag = randomUUID();
const short = tag.slice(0, 8);
const password = `Pw-${randomUUID()}`;
const userEmails: string[] = [];
const orgIds: string[] = [];

interface Person {
  id: string;
  cookie: string;
}

async function person(prefix: string): Promise<Person> {
  const email = `${prefix}-${tag}@example.test`;
  userEmails.push(email);
  const { id } = await createCredentialUser(auth, {
    email,
    password,
    name: `${prefix} Person`,
    emailVerified: true,
  });
  const res = await request(app)
    .post('/api/auth/sign-in/email')
    .set('x-forwarded-for', nextClientIp())
    .set('origin', WEB_ORIGIN)
    .send({ email, password });
  expect(res.status).toBe(200);
  const setCookie = res.headers['set-cookie'] as unknown as string[];
  const cookie = setCookie.find((h) => h.startsWith('better-auth.session_token='));
  if (!cookie) throw new Error('No session cookie');
  return { id, cookie: cookie.split(';')[0] ?? '' };
}

let owner: Person, admin: Person, staff: Person, ownerB: Person, outsider: Person;
let orgA: string, orgB: string;
const slugA = `pics-a-${short}`;

let photo: Buffer;
beforeAll(async () => {
  [owner, admin, staff, ownerB, outsider] = (await Promise.all(
    ['owner', 'admin', 'staff', 'ownerb', 'outsider'].map(person),
  )) as [Person, Person, Person, Person, Person];
  const make = async (name: string, ownerUserId: string, slug?: string) =>
    (await createOrganization(db, { name, timezone: 'Asia/Manila', ownerUserId, slug })).id;
  orgA = await make(`Pics A ${tag}`, owner.id, slugA);
  orgB = await make(`Pics B ${tag}`, ownerB.id, `pics-b-${short}`);
  orgIds.push(orgA, orgB);
  await setOrganizationPlan(db, orgA, 'WEBSITE');
  await db.membership.createMany({
    data: [
      { organizationId: orgA, userId: admin.id, role: 'ADMIN' },
      { organizationId: orgA, userId: staff.id, role: 'STAFF' },
    ],
  });
  photo = await sharp({ create: { width: 60, height: 40, channels: 3, background: '#0e7490' } })
    .jpeg()
    .toBuffer();
});

afterAll(async () => {
  await db.organization.deleteMany({ where: { id: { in: orgIds } } });
  await db.user.deleteMany({ where: { email: { in: userEmails } } });
  await db.$disconnect();
});

/** Each test starts from a published site with no pictures. */
beforeEach(async () => {
  await setOrganizationPlan(db, orgA, 'WEBSITE');
  await db.siteImage.deleteMany({ where: { organizationId: orgA } });
  await db.image.deleteMany({ where: { organizationId: orgA } });
  await db.organizationSite.deleteMany({ where: { organizationId: orgA } });
  const draft = await saveDraft(owner, defaultWebsiteContent('Pics A', null));
  expect(draft.status).toBe(200);
  expect((await post(owner, 'publish')).status).toBe(200);
});

const path = (org: string, rest = '') => `/api/v1/organizations/${org}/website${rest}`;
const saveDraft = (who: Person, body: object) =>
  request(app)
    .put(path(orgA, '/draft'))
    .set('origin', WEB_ORIGIN)
    .set('cookie', who.cookie)
    .send(body);
const post = (who: Person, action: 'publish' | 'unpublish') =>
  request(app)
    .post(path(orgA, `/${action}`))
    .set('origin', WEB_ORIGIN)
    .set('cookie', who.cookie);
const put = (who: Person, slot: string, org = orgA, file: Buffer = photo) =>
  request(app)
    .put(path(org, `/images/${slot}`))
    .set('origin', WEB_ORIGIN)
    .set('cookie', who.cookie)
    .attach('photo', file, 'a.jpg');
const remove = (who: Person, slot: string, org = orgA) =>
  request(app)
    .delete(path(org, `/images/${slot}`))
    .set('origin', WEB_ORIGIN)
    .set('cookie', who.cookie);
const publicImages = async () => {
  const res = await request(app)
    .get(`/api/v1/public/organizations/${slugA}/website`)
    .set('x-forwarded-for', nextClientIp());
  expect(res.status).toBe(200);
  return publicWebsiteResponseSchema.parse(res.body).website?.images ?? null;
};

const messageOf = (body: unknown) => errorResponseSchema.parse(body).error.message;

/** Uploads into the draft and returns the new image's id. */
async function upload(slot: WebsiteImageSlot, who: Person = owner): Promise<string> {
  const res = await put(who, slot);
  expect(res.status).toBe(200);
  const id = websiteResponseSchema.parse(res.body).draftImages[slot]?.id;
  if (!id) throw new Error('No image');
  return id;
}

/** Whether the image's row and stored object both still exist. */
async function exists(imageId: string): Promise<boolean> {
  const row = await db.image.findUnique({ where: { id: imageId }, select: { key: true } });
  if (!row) return false;
  expect(storage.objects.has(row.key)).toBe(true);
  return true;
}

describe('who may change the pictures', () => {
  it('refuses staff, other businesses and the Booking page plan, storing nothing', async () => {
    expect((await put(staff, 'logo')).status).toBe(403);
    expect((await remove(staff, 'logo')).status).toBe(403);
    expect((await put(outsider, 'logo')).status).toBe(404);
    expect((await put(owner, 'logo', orgB)).status).toBe(404);
    const res = await put(ownerB, 'logo', orgB);
    expect(res.status).toBe(403);
    expect(messageOf(res.body)).toBe(NEEDS_WEBSITE_PLAN);
    // Removing is allowed on any plan; with nothing there it is simply done.
    expect((await remove(ownerB, 'logo', orgB)).status).toBe(200);
    expect(await db.image.count({ where: { organizationId: { in: [orgA, orgB] } } })).toBe(0);
  });

  it('lets the owner and admins upload', async () => {
    await upload('logo', owner);
    await upload('cover', admin);
  });

  it('refuses an unknown slot and a file that is not a photo', async () => {
    expect((await put(owner, 'gallery')).status).toBe(404);
    const res = await put(owner, 'logo', orgA, Buffer.from('not a photo at all'));
    expect(res.status).toBe(400);
    expect(messageOf(res.body)).toBe(NOT_A_PHOTO);
    expect(await db.image.count({ where: { organizationId: orgA } })).toBe(0);
  });

  it('refuses uploads when storage is off, and shows no pictures', async () => {
    const off = buildTestApp({ db, imageStorage: null }).app;
    const res = await request(off)
      .put(path(orgA, '/images/logo'))
      .set('origin', WEB_ORIGIN)
      .set('cookie', owner.cookie)
      .attach('photo', photo, 'a.jpg');
    expect(res.status).toBe(503);
    expect(messageOf(res.body)).toBe(UPLOADS_OFF);
    await upload('logo');
    const read = await request(off).get(path(orgA)).set('cookie', owner.cookie);
    expect(websiteResponseSchema.parse(read.body).draftImages.logo).toBeNull();
  });
});

describe('draft and published pictures', () => {
  it('puts an upload in the draft only; publishing shows it', async () => {
    const id = await upload('logo');
    const res = await request(app).get(path(orgA)).set('cookie', staff.cookie);
    const site = websiteResponseSchema.parse(res.body);
    expect(site.draftImages.logo?.url).toMatch(new RegExp(`^${MEDIA_ORIGIN}/i/`));
    expect(site.draftImages.cover).toBeNull();
    expect(site.unpublishedChanges).toBe(true);
    expect(site.liveLogo).toBeNull();
    expect((await publicImages())?.logo).toBeNull();

    const published = websiteResponseSchema.parse((await post(owner, 'publish')).body);
    expect(published.unpublishedChanges).toBe(false);
    expect(published.liveLogo?.id).toBe(id);
    expect((await publicImages())?.logo?.id).toBe(id);
  });

  it('keeps a published picture until a publish stops using it', async () => {
    const first = await upload('cover');
    await post(owner, 'publish');
    const second = await upload('cover');
    expect(await exists(first)).toBe(true);
    expect((await publicImages())?.cover?.id).toBe(first);

    await post(owner, 'publish');
    expect((await publicImages())?.cover?.id).toBe(second);
    expect(await exists(first)).toBe(false);
    expect(await exists(second)).toBe(true);
  });

  it('deletes a draft picture replaced before it was ever published', async () => {
    const first = await upload('about');
    const second = await upload('about');
    expect(await exists(first)).toBe(false);
    expect(await exists(second)).toBe(true);
  });

  it('removes from the draft: deleted at once if unpublished, after the next publish if not', async () => {
    const logo = await upload('logo');
    await post(owner, 'publish');
    const about = await upload('about');

    const res = await remove(owner, 'about');
    expect(res.status).toBe(200);
    expect(websiteResponseSchema.parse(res.body).draftImages.about).toBeNull();
    expect(await exists(about)).toBe(false);

    const removed = websiteResponseSchema.parse((await remove(admin, 'logo')).body);
    expect(removed.draftImages.logo).toBeNull();
    expect(removed.unpublishedChanges).toBe(true);
    expect(await exists(logo)).toBe(true);
    expect((await publicImages())?.logo?.id).toBe(logo);

    await post(owner, 'publish');
    expect((await publicImages())?.logo).toBeNull();
    expect(await exists(logo)).toBe(false);
  });

  it('treats removing an empty slot as done', async () => {
    const res = await remove(owner, 'cover');
    expect(res.status).toBe(200);
    expect(websiteResponseSchema.parse(res.body).draftImages.cover).toBeNull();
  });

  it('publishes the about photo description with the text', async () => {
    const content = defaultWebsiteContent('Pics A', 'About us.');
    content.about.photoAlt = 'Our boat at the pier';
    expect((await saveDraft(owner, content)).status).toBe(200);
    await post(owner, 'publish');
    const res = await request(app)
      .get(`/api/v1/public/organizations/${slugA}/website`)
      .set('x-forwarded-for', nextClientIp());
    expect(publicWebsiteResponseSchema.parse(res.body).website?.content.about.photoAlt).toBe(
      'Our boat at the pier',
    );
  });
});

describe('plans', () => {
  it('keeps the pictures when the business leaves the Website plan and comes back', async () => {
    const cover = await upload('cover');
    await post(owner, 'publish');
    await setOrganizationPlan(db, orgA, 'BOOKING_PAGE');
    expect(await publicImages()).toBeNull();
    expect((await put(owner, 'cover')).status).toBe(403);
    expect(await exists(cover)).toBe(true);

    await setOrganizationPlan(db, orgA, 'WEBSITE');
    expect((await post(owner, 'publish')).status).toBe(200);
    expect((await publicImages())?.cover?.id).toBe(cover);
  });

  it('shows the live logo to members only while the site is live', async () => {
    const logo = await upload('logo');
    await post(owner, 'publish');
    const read = async () =>
      websiteResponseSchema.parse(
        (await request(app).get(path(orgA)).set('cookie', staff.cookie)).body,
      ).liveLogo?.id ?? null;
    expect(await read()).toBe(logo);
    await post(owner, 'unpublish');
    expect(await read()).toBeNull();
    await post(owner, 'publish');
    await setOrganizationPlan(db, orgA, 'BOOKING_PAGE');
    expect(await read()).toBeNull();
    await setOrganizationPlan(db, orgA, 'WEBSITE');
  });

  it('lets a business off the Website plan take a picture away from both copies', async () => {
    const logo = await upload('logo');
    await post(owner, 'publish');
    const cover = await upload('cover');
    await post(owner, 'publish');
    await setOrganizationPlan(db, orgA, 'BOOKING_PAGE');
    expect((await remove(staff, 'logo')).status).toBe(403);

    const res = await remove(admin, 'logo');
    expect(res.status).toBe(200);
    const site = websiteResponseSchema.parse(res.body);
    expect(site.plan).toBe('BOOKING_PAGE');
    expect(site.draftImages.logo).toBeNull();
    expect(await exists(logo)).toBe(false);
    expect(await db.siteImage.count({ where: { organizationId: orgA, slot: 'LOGO' } })).toBe(0);

    // Back on the Website plan, the published copy has the cover and no logo.
    await setOrganizationPlan(db, orgA, 'WEBSITE');
    await db.organizationSite.update({ where: { organizationId: orgA }, data: { live: true } });
    const shown = await publicImages();
    expect(shown?.logo).toBeNull();
    expect(shown?.cover?.id).toBe(cover);
  });
});

describe('integrity', () => {
  it('leaves exactly one picture in a slot after two uploads at once', async () => {
    const [a, b] = await Promise.all([put(owner, 'logo'), put(admin, 'logo')]);
    expect([a.status, b.status]).toEqual([200, 200]);
    const rows = await db.siteImage.findMany({ where: { organizationId: orgA } });
    expect(rows).toHaveLength(1);
    expect(await db.image.count({ where: { organizationId: orgA } })).toBe(1);
  });

  it('refuses, in the database, a picture from another business', async () => {
    const other = await db.image.create({
      data: { organizationId: orgB, key: `i/${randomUUID()}.webp`, width: 1, height: 1, bytes: 1 },
    });
    await expect(
      db.siteImage.create({
        data: { organizationId: orgA, copy: 'DRAFT', slot: 'LOGO', imageId: other.id },
      }),
    ).rejects.toThrow();
    await db.image.delete({ where: { id: other.id } });
  });

  it('is never swept while either copy uses it', async () => {
    const published = await upload('logo');
    await post(owner, 'publish');
    await remove(owner, 'logo'); // now in the published copy only
    const drafted = await upload('cover'); // in the draft only
    const old = new Date('2000-01-01T00:00:00Z');
    await db.image.updateMany({ where: { organizationId: orgA }, data: { createdAt: old } });

    await sweepUnusedImages(db, storage, new Date('2000-01-03T00:00:00Z'));
    expect(await exists(published)).toBe(true);
    expect(await exists(drafted)).toBe(true);
  });

  it('refuses, in the database, one picture in two slots of a copy', async () => {
    const logo = await upload('logo');
    await expect(
      db.siteImage.create({
        data: { organizationId: orgA, copy: 'DRAFT', slot: 'COVER', imageId: logo },
      }),
    ).rejects.toThrow();
  });

  it('never deletes a picture still in use', async () => {
    const logo = await upload('logo');
    const row = await db.image.findUniqueOrThrow({ where: { id: logo }, select: { key: true } });
    await expect(discardImage(db, storage, { id: logo, key: row.key })).rejects.toThrow(
      IMAGE_IN_USE,
    );
    expect(await exists(logo)).toBe(true);
  });

  it('sweeps a picture once neither copy uses it', async () => {
    const logo = await upload('logo');
    await post(owner, 'publish');
    // As if the publish's own delete had failed: detached, but still stored.
    await db.siteImage.deleteMany({ where: { organizationId: orgA } });
    const old = new Date('2000-01-01T00:00:00Z');
    await db.image.updateMany({ where: { id: logo }, data: { createdAt: old } });
    await sweepUnusedImages(db, storage, new Date('2000-01-03T00:00:00Z'));
    expect(await exists(logo)).toBe(false);
  });

  it('keeps the copies whole when a publish and uploads run at once', async () => {
    await upload('cover');
    const results = await Promise.all([
      put(owner, 'cover'),
      post(admin, 'publish'),
      put(admin, 'logo'),
      remove(owner, 'cover'),
      post(owner, 'publish'),
    ]);
    expect(results.map((res) => res.status)).toEqual([200, 200, 200, 200, 200]);
    // Every picture either copy names is stored, and every stored picture is named.
    const rows = await db.siteImage.findMany({
      where: { organizationId: orgA },
      select: { image: { select: { id: true, key: true } } },
    });
    for (const { image } of rows) expect(storage.objects.has(image.key)).toBe(true);
    const named = new Set(rows.map((row) => row.image.id));
    const stored = await db.image.findMany({
      where: { organizationId: orgA },
      select: { id: true },
    });
    expect(stored.filter((image) => !named.has(image.id))).toEqual([]);
  });
});
