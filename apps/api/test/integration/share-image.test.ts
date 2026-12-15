import { randomUUID } from 'node:crypto';
import { createCredentialUser } from '@agova/auth';
import { defaultWebsiteContent } from '@agova/validation';
import sharp from 'sharp';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMemoryImageStorage, newImageKey } from '../../src/media/storage';
import { createOrganization, setOrganizationPlan } from '../../src/organizations/service';
import { buildTestApp, MEDIA_ORIGIN, nextClientIp } from '../helpers';
import { integrationDb } from './db';

// The picture a shared link shows (ADR-0006 decision 6), against real PostgreSQL.
//   Org A (Website plan, live site with a cover): a published trip with photos, a draft trip
//   with a photo.   Org B (Booking page plan): a published trip with a photo, a website cover,
//   neither shown (ADR-0017, amended 2026-12-15).   Org C (Website plan, no site): no photos.
const db = integrationDb();
const storage = createMemoryImageStorage(MEDIA_ORIGIN);
const { app, auth } = buildTestApp({ db, imageStorage: storage });
const tag = randomUUID();
const short = tag.slice(0, 8);
const orgIds: string[] = [];
let ownerEmail = '';

const slugA = `share-a-${short}`;
const slugB = `share-b-${short}`;
const slugC = `share-c-${short}`;
let orgA: string, orgB: string, orgC: string;
let tripA: string, draftTripA: string, tripB: string;
const colours = { cover: '#0e7490', tripA: '#c2410c', draftA: '#15803d', tripB: '#7c3aed' };

async function image(org: string, colour: string): Promise<string> {
  const body = await sharp({ create: { width: 800, height: 600, channels: 3, background: colour } })
    .webp()
    .toBuffer();
  const key = newImageKey();
  await storage.put(key, body, 'image/webp');
  const row = await db.image.create({
    data: { organizationId: org, key, width: 800, height: 600, bytes: body.byteLength },
  });
  return row.id;
}

async function trip(
  org: string,
  name: string,
  status: 'PUBLISHED' | 'DRAFT' | 'ARCHIVED',
  colour: string,
) {
  const service = await db.service.create({
    data: {
      organizationId: org,
      name,
      status,
      durationMinutes: 480,
      defaultCapacity: 12,
      adultPrice: 150000,
    },
  });
  await db.servicePhoto.create({
    data: {
      organizationId: org,
      serviceId: service.id,
      position: 0,
      imageId: await image(org, colour),
    },
  });
  return service.id;
}

beforeAll(async () => {
  ownerEmail = `owner-${tag}@example.test`;
  const { id: owner } = await createCredentialUser(auth, {
    email: ownerEmail,
    password: `Pw-${randomUUID()}`,
    name: 'Owner',
    emailVerified: true,
  });
  const make = async (slug: string) =>
    (
      await createOrganization(db, {
        name: slug,
        timezone: 'Asia/Manila',
        ownerUserId: owner,
        slug,
      })
    ).id;
  orgA = await make(slugA);
  orgB = await make(slugB);
  orgC = await make(slugC);
  orgIds.push(orgA, orgB, orgC);
  await setOrganizationPlan(db, orgA, 'WEBSITE');
  await setOrganizationPlan(db, orgC, 'WEBSITE');

  tripA = await trip(orgA, 'A trip', 'PUBLISHED', colours.tripA);
  draftTripA = await trip(orgA, 'A draft', 'DRAFT', colours.draftA);
  tripB = await trip(orgB, 'B trip', 'PUBLISHED', colours.tripB);
  for (const org of [orgA, orgB]) {
    const content = defaultWebsiteContent('Site', null);
    await db.organizationSite.create({
      data: {
        organizationId: org,
        draft: content,
        published: content,
        live: true,
        publishedAt: new Date(),
      },
    });
    await db.siteImage.create({
      data: {
        organizationId: org,
        copy: 'PUBLISHED',
        slot: 'COVER',
        imageId: await image(org, colours.cover),
      },
    });
  }
});

afterAll(async () => {
  await db.organization.deleteMany({ where: { id: { in: orgIds } } });
  await db.user.deleteMany({ where: { email: ownerEmail } });
  await db.$disconnect();
});

const shareImage = (slug: string, query = '') =>
  request(app)
    .get(`/api/v1/public/organizations/${slug}/share-image${query}`)
    .set('x-forwarded-for', nextClientIp())
    .buffer(true)
    .parse((res, done) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => done(null, Buffer.concat(chunks)));
    });

/** The JPEG's size, and the colour at its centre as #rrggbb. */
async function read(body: Buffer) {
  const meta = await sharp(body).metadata();
  const { data } = await sharp(body)
    .extract({ left: 600, top: 315, width: 1, height: 1 })
    .raw()
    .toBuffer({ resolveWithObject: true });
  const hex = `#${[...data.subarray(0, 3)].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
  return { format: meta.format, width: meta.width, height: meta.height, hex };
}

/** Whether two colours are within JPEG's rounding of each other. */
function near(a: string, b: string): boolean {
  const parts = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const [x, y] = [parts(a), parts(b)];
  return x.every((value, i) => Math.abs(value - (y[i] ?? 0)) <= 8);
}

describe('the picture a shared link shows', () => {
  it("shows a live website's cover as a 1200 × 630 JPEG", async () => {
    const res = await shareImage(slugA);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('image/jpeg');
    expect(res.headers['cache-control']).toBe('public, max-age=3600');
    const jpeg = await read(res.body as Buffer);
    expect(jpeg).toMatchObject({ format: 'jpeg', width: 1200, height: 630 });
    expect(near(jpeg.hex, colours.cover)).toBe(true);
  });

  it("shows a trip's first photo for the trip's link", async () => {
    const res = await shareImage(slugA, `?trip=${tripA}`);
    expect(res.status).toBe(200);
    expect(near((await read(res.body as Buffer)).hex, colours.tripA)).toBe(true);
  });

  it('shows no picture for a business on the Booking page plan', async () => {
    // Org B has a cover in its published copy and a trip photo, but trip photos and websites
    // come with the Website plan.
    expect((await shareImage(slugB)).status).toBe(404);
    expect((await shareImage(slugB, `?trip=${tripB}`)).status).toBe(404);
    await setOrganizationPlan(db, orgB, 'WEBSITE');
    try {
      // On the Website plan its trip's photo shows again.
      const res = await shareImage(slugB, `?trip=${tripB}`);
      expect(res.status).toBe(200);
      expect(near((await read(res.body as Buffer)).hex, colours.tripB)).toBe(true);
    } finally {
      await setOrganizationPlan(db, orgB, 'BOOKING_PAGE');
    }
  });

  it('shows nothing guests cannot see', async () => {
    expect((await shareImage(slugA, `?trip=${draftTripA}`)).status).toBe(404);
    expect((await shareImage(slugA, `?trip=${tripB}`)).status).toBe(404);
    expect((await shareImage(slugA, '?trip=not-an-id')).status).toBe(404);
    const missing = await shareImage(slugC);
    expect(missing.status).toBe(404);
    expect(missing.headers['cache-control']).toBe('no-store');
    expect((await shareImage(`missing-${short}`)).status).toBe(404);
  });

  it('shows nothing when photo storage is off', async () => {
    const off = buildTestApp({ db, imageStorage: null }).app;
    const res = await request(off)
      .get(`/api/v1/public/organizations/${slugA}/share-image`)
      .set('x-forwarded-for', nextClientIp());
    expect(res.status).toBe(404);
  });

  it('never shows an archived trip, or a photo after the first', async () => {
    const archived = await trip(orgA, 'A old', 'ARCHIVED', colours.draftA);
    expect((await shareImage(slugA, `?trip=${archived}`)).status).toBe(404);
    await db.servicePhoto.create({
      data: {
        organizationId: orgA,
        serviceId: tripA,
        position: 1,
        imageId: await image(orgA, '#000000'),
      },
    });
    const res = await shareImage(slugA, `?trip=${tripA}`);
    expect(near((await read(res.body as Buffer)).hex, colours.tripA)).toBe(true);
  });

  it('falls back to the first trip photo while the website is down', async () => {
    await db.organizationSite.update({ where: { organizationId: orgA }, data: { live: false } });
    try {
      const res = await shareImage(slugA);
      expect(near((await read(res.body as Buffer)).hex, colours.tripA)).toBe(true);
    } finally {
      await db.organizationSite.update({ where: { organizationId: orgA }, data: { live: true } });
    }
  });

  it('stops showing a photo once it is removed, even after it was shared', async () => {
    const tripId = await trip(orgC, 'C trip', 'PUBLISHED', colours.tripB);
    expect((await shareImage(slugC, `?trip=${tripId}`)).status).toBe(200);
    await db.servicePhoto.deleteMany({ where: { serviceId: tripId } });
    expect((await shareImage(slugC, `?trip=${tripId}`)).status).toBe(404);
  });

  it('makes one preview for crawlers that arrive together', async () => {
    const tripId = await trip(orgC, 'C together', 'PUBLISHED', colours.tripA);
    let reads = 0;
    const counting = {
      ...storage,
      get: (key: string) => {
        reads += 1;
        return storage.get(key);
      },
    };
    const together = buildTestApp({ db, imageStorage: counting }).app;
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        request(together)
          .get(`/api/v1/public/organizations/${slugC}/share-image?trip=${tripId}`)
          .set('x-forwarded-for', nextClientIp()),
      ),
    );
    expect(results.map((res) => res.status)).toEqual([200, 200, 200, 200, 200]);
    expect(reads).toBe(1);
  });
});
