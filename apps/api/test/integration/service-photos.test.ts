import { randomUUID } from 'node:crypto';
import { createCredentialUser } from '@agova/auth';
import {
  errorResponseSchema,
  publicCatalogResponseSchema,
  servicePhotosResponseSchema,
} from '@agova/validation';
import sharp from 'sharp';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { NOT_A_PHOTO } from '../../src/media/images';
import { PHOTOS_CHANGED, sweepUnusedImages, TOO_MANY_PHOTOS } from '../../src/media/photos';
import { NEEDS_WEBSITE_PLAN_FOR_PHOTOS, UPLOADS_OFF } from '../../src/media/routes';
import {
  createMemoryImageStorage,
  ImageStorageError,
  newImageKey,
  type ImageStorage,
  type MemoryImageStorage,
} from '../../src/media/storage';
import { TOO_LARGE } from '../../src/media/upload';
import { createOrganization } from '../../src/organizations/service';
import { buildTestApp, MEDIA_ORIGIN, nextClientIp, WEB_ORIGIN } from '../helpers';
import { integrationDb } from './db';

// A trip's photos (ADR-0018) against real PostgreSQL, with photos kept in memory.
//   Org A: owner, admin, staff.   Org B: ownerB.   outsider: no organization.
const db = integrationDb();
const storage = createMemoryImageStorage(MEDIA_ORIGIN);
const { app, auth } = buildTestApp({ db, imageStorage: storage });
const tag = randomUUID();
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
let orgA: string;
let orgB: string;
let tripB: string;

async function trip(org: string): Promise<string> {
  return (
    await db.service.create({
      data: {
        organizationId: org,
        name: `Tour ${randomUUID().slice(0, 8)}`,
        durationMinutes: 480,
        defaultCapacity: 12,
        adultPrice: 150000,
      },
    })
  ).id;
}

beforeAll(async () => {
  [owner, admin, staff, ownerB, outsider] = (await Promise.all(
    ['owner', 'admin', 'staff', 'ownerb', 'outsider'].map(person),
  )) as [Person, Person, Person, Person, Person];
  orgA = (
    await createOrganization(db, {
      name: `PA ${tag}`,
      timezone: 'Asia/Manila',
      ownerUserId: owner.id,
    })
  ).id;
  orgB = (
    await createOrganization(db, {
      name: `PB ${tag}`,
      timezone: 'Asia/Manila',
      ownerUserId: ownerB.id,
    })
  ).id;
  orgIds.push(orgA, orgB);
  // Trip descriptions, photos and package details need the Website plan (ADR-0017, amended
  // 2026-12-15); these tests are about everything else, and the plan has its own tests.
  await db.organization.updateMany({
    where: { id: { in: [orgA, orgB] } },
    data: { plan: 'WEBSITE' },
  });

  await db.membership.createMany({
    data: [
      { organizationId: orgA, userId: admin.id, role: 'ADMIN' },
      { organizationId: orgA, userId: staff.id, role: 'STAFF' },
    ],
  });
  tripB = await trip(orgB);
});

afterAll(async () => {
  await db.organization.deleteMany({ where: { id: { in: orgIds } } });
  await db.user.deleteMany({ where: { email: { in: userEmails } } });
  await db.$disconnect();
});

const photosPath = (org: string, serviceId: string) =>
  `/api/v1/organizations/${org}/services/${serviceId}/photos`;

let jpeg: Buffer;
/** A small photo for tests that upload many: re-encoding the large one is slow. */
let small: Buffer;
beforeAll(async () => {
  small = await sharp({ create: { width: 40, height: 30, channels: 3, background: '#0e7490' } })
    .jpeg()
    .toBuffer();
  jpeg = await sharp({ create: { width: 3000, height: 2000, channels: 3, background: '#c2410c' } })
    .jpeg()
    .withExif({ IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '11/1 10/1 0/1' } })
    .toBuffer();
});

function upload(who: Person, org: string, serviceId: string, file: Buffer = jpeg, name = 'a.jpg') {
  return request(app)
    .post(photosPath(org, serviceId))
    .set('cookie', who.cookie)
    .set('origin', WEB_ORIGIN)
    .attach('photo', file, name);
}

function list(who: Person, org: string, serviceId: string) {
  return request(app).get(photosPath(org, serviceId)).set('cookie', who.cookie);
}

const photosOf = (body: unknown) => servicePhotosResponseSchema.parse(body).photos;
const messageOf = (body: unknown) => errorResponseSchema.parse(body).error.message;

describe('uploading', () => {
  let tripA: string;
  beforeEach(async () => {
    tripA = await trip(orgA);
  });

  it('stores a clean WebP copy and answers with the photos', async () => {
    const before = storage.objects.size;
    const res = await upload(owner, orgA, tripA);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const [photo] = photosOf(res.body);
    expect(photo).toMatchObject({ width: 2000, height: 1333 });
    expect(photo?.url.startsWith(`${MEDIA_ORIGIN}/i/`)).toBe(true);
    expect(storage.objects.size).toBe(before + 1);

    const row = await db.image.findUniqueOrThrow({ where: { id: photo!.id } });
    expect(row).toMatchObject({ organizationId: orgA, uploadedById: owner.id, width: 2000 });
    const stored = storage.objects.get(row.key);
    expect(stored?.contentType).toBe('image/webp');
    expect(row.bytes).toBe(stored?.body.byteLength);
    expect((await sharp(stored!.body).metadata()).exif).toBeUndefined();
  });

  it('lets owners and admins add, and every member see', async () => {
    expect((await upload(admin, orgA, tripA)).status).toBe(201);
    expect((await upload(staff, orgA, tripA)).status).toBe(403);
    const seen = await list(staff, orgA, tripA);
    expect(seen.status).toBe(200);
    expect(photosOf(seen.body)).toHaveLength(1);
  });

  it("keeps one business out of another's trips", async () => {
    // Not a member: the organization is not found.
    expect((await upload(outsider, orgA, tripA)).status).toBe(404);
    expect((await list(ownerB, orgA, tripA)).status).toBe(404);
    // A member of B naming A's trip under B: the trip is not found.
    expect((await upload(ownerB, orgB, tripA)).status).toBe(404);
    expect((await list(ownerB, orgB, tripA)).status).toBe(404);
    expect(await db.servicePhoto.count({ where: { serviceId: tripA } })).toBe(0);
  });

  it('refuses what is not one JPEG, PNG or WebP photo', async () => {
    const gif = await sharp({ create: { width: 4, height: 4, channels: 3, background: '#fff' } })
      .gif()
      .toBuffer();
    const renamed = await upload(owner, orgA, tripA, gif, 'photo.jpg');
    expect(renamed.status).toBe(400);
    expect(messageOf(renamed.body)).toBe(NOT_A_PHOTO);

    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>');
    expect((await upload(owner, orgA, tripA, svg, 'x.svg')).status).toBe(400);

    const none = await request(app)
      .post(photosPath(orgA, tripA))
      .set('cookie', owner.cookie)
      .set('origin', WEB_ORIGIN)
      .field('note', 'hello');
    expect(none.status).toBe(400);

    const two = await request(app)
      .post(photosPath(orgA, tripA))
      .set('cookie', owner.cookie)
      .set('origin', WEB_ORIGIN)
      .attach('photo', jpeg, 'a.jpg')
      .attach('photo', jpeg, 'b.jpg');
    expect(two.status).toBe(400);

    const json = await request(app)
      .post(photosPath(orgA, tripA))
      .set('cookie', owner.cookie)
      .set('origin', WEB_ORIGIN)
      .send({ photo: 'data:image/jpeg;base64,AAAA' });
    expect(json.status).toBe(400);

    expect(await db.servicePhoto.count({ where: { serviceId: tripA } })).toBe(0);
    expect(await db.image.count({ where: { organizationId: orgA, servicePhoto: null } })).toBe(0);
  });

  it('refuses a file over 10 MB', async () => {
    const big = Buffer.alloc(10 * 1024 * 1024 + 1);
    jpeg.copy(big);
    const res = await upload(owner, orgA, tripA, big);
    expect(res.status).toBe(400);
    expect(messageOf(res.body)).toBe(TOO_LARGE);
  });

  it('refuses an upload from another site (CSRF)', async () => {
    const res = await request(app)
      .post(photosPath(orgA, tripA))
      .set('cookie', owner.cookie)
      .set('origin', 'https://evil.example')
      .attach('photo', jpeg, 'a.jpg');
    expect(res.status).toBe(403);
  });

  it('stops at 10 a trip, also when uploads race', async () => {
    for (let i = 0; i < 8; i += 1)
      expect((await upload(owner, orgA, tripA, small)).status).toBe(201);
    const imagesBefore = await db.image.count({ where: { organizationId: orgA } });
    const raced = await Promise.all([1, 2, 3].map(() => upload(owner, orgA, tripA, small)));
    expect(raced.map((r) => r.status).sort()).toEqual([201, 201, 409]);
    const refused = raced.find((r) => r.status === 409);
    expect(messageOf(refused?.body)).toBe(TOO_MANY_PHOTOS);
    const full = await upload(owner, orgA, tripA, small);
    expect(full.status).toBe(409);

    const positions = await db.servicePhoto.findMany({
      where: { serviceId: tripA },
      orderBy: { position: 'asc' },
      select: { position: true },
    });
    expect(positions.map((p) => p.position)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    // The refused uploads left nothing behind.
    expect(await db.image.count({ where: { organizationId: orgA } })).toBe(imagesBefore + 2);
  }, 30_000);
});

describe('ordering and removing', () => {
  let tripA: string;
  let ids: string[];
  beforeEach(async () => {
    tripA = await trip(orgA);
    for (let i = 0; i < 3; i += 1) await upload(owner, orgA, tripA, small);
    ids = photosOf((await list(owner, orgA, tripA)).body).map((p) => p.id);
  });

  const reorder = (who: Person, imageIds: string[]) =>
    request(app)
      .put(photosPath(orgA, tripA))
      .set('cookie', who.cookie)
      .set('origin', WEB_ORIGIN)
      .send({ imageIds });
  const remove = (who: Person, imageId: string, serviceId = tripA, org = orgA) =>
    request(app)
      .delete(`${photosPath(org, serviceId)}/${imageId}`)
      .set('cookie', who.cookie)
      .set('origin', WEB_ORIGIN);

  it('puts the photos in a new order', async () => {
    const [a, b, c] = ids as [string, string, string];
    const res = await reorder(admin, [c, a, b]);
    expect(res.status).toBe(200);
    expect(photosOf(res.body).map((p) => p.id)).toEqual([c, a, b]);
    expect(photosOf((await list(staff, orgA, tripA)).body).map((p) => p.id)).toEqual([c, a, b]);
  });

  it('refuses an order that is not the same photos, each once', async () => {
    const [a, b, c] = ids as [string, string, string];
    const theirs = photosOf((await upload(ownerB, orgB, tripB, small)).body)[0]!.id;
    for (const wrong of [
      [a, b],
      [a, b, c, theirs],
      [a, b, theirs],
    ]) {
      const res = await reorder(owner, wrong);
      expect(res.status, JSON.stringify(wrong)).toBe(409);
      expect(messageOf(res.body)).toBe(PHOTOS_CHANGED);
    }
    expect((await reorder(owner, [a, a, b])).status).toBe(400);
    expect((await reorder(staff, [c, b, a])).status).toBe(403);
    expect(photosOf((await list(owner, orgA, tripA)).body).map((p) => p.id)).toEqual(ids);
  });

  it('removes a photo, deletes it, and closes the gap', async () => {
    const [a, b, c] = ids as [string, string, string];
    const key = (await db.image.findUniqueOrThrow({ where: { id: b } })).key;
    expect(storage.objects.has(key)).toBe(true);
    const res = await remove(owner, b);
    expect(res.status).toBe(200);
    expect(photosOf(res.body).map((p) => p.id)).toEqual([a, c]);
    expect(storage.objects.has(key)).toBe(false);
    expect(await db.image.findUnique({ where: { id: b } })).toBeNull();
    const positions = await db.servicePhoto.findMany({
      where: { serviceId: tripA },
      orderBy: { position: 'asc' },
      select: { position: true },
    });
    expect(positions.map((p) => p.position)).toEqual([0, 1]);
  });

  it("refuses staff, and another business's photo", async () => {
    expect((await remove(staff, ids[0]!)).status).toBe(403);
    const theirs = photosOf((await upload(ownerB, orgB, tripB, small)).body)[0]!.id;
    // Their photo named under our trip, and our photo named under their trip.
    expect((await remove(owner, theirs)).status).toBe(404);
    expect((await remove(ownerB, ids[0]!, tripB, orgB)).status).toBe(404);
    expect(await db.image.findUnique({ where: { id: theirs } })).not.toBeNull();
    expect(photosOf((await list(owner, orgA, tripA)).body)).toHaveLength(3);
  });
});

describe('when storage fails or is off', () => {
  it('removes the record of an upload storage refused', async () => {
    const failing: ImageStorage = {
      // R2 refusing (here bad credentials) is the server's failure, not the uploader's.
      put: () => Promise.reject(new ImageStorageError('put', 403)),
      delete: () => Promise.resolve(),
      get: () => Promise.resolve(null),
      url: (key) => `${MEDIA_ORIGIN}/${key}`,
    };
    const broken = buildTestApp({ db, imageStorage: failing });
    const tripA = await trip(orgA);
    const before = await db.image.count({ where: { organizationId: orgA } });
    const res = await request(broken.app)
      .post(photosPath(orgA, tripA))
      .set('cookie', owner.cookie)
      .set('origin', WEB_ORIGIN)
      .attach('photo', jpeg, 'a.jpg');
    expect(res.status).toBe(500);
    expect(await db.image.count({ where: { organizationId: orgA } })).toBe(before);
  });

  it('shows no photos and refuses changes when uploads are off', async () => {
    const off = buildTestApp({ db, imageStorage: null });
    const tripA = await trip(orgA);
    const seen = await request(off.app).get(photosPath(orgA, tripA)).set('cookie', owner.cookie);
    expect(photosOf(seen.body)).toEqual([]);
    const res = await request(off.app)
      .post(photosPath(orgA, tripA))
      .set('cookie', owner.cookie)
      .set('origin', WEB_ORIGIN)
      .attach('photo', jpeg, 'a.jpg');
    expect(res.status).toBe(503);
    expect(messageOf(res.body)).toBe(UPLOADS_OFF);
  });
});

describe('the public trip page', () => {
  it("shows a published trip's photos in order, and nothing when uploads are off", async () => {
    const slug = `photos-${tag.slice(0, 8)}`;
    await db.organization.update({ where: { id: orgA }, data: { slug } });
    const tripA = await trip(orgA);
    await db.service.update({ where: { id: tripA }, data: { status: 'PUBLISHED' } });
    await upload(owner, orgA, tripA, small);
    const ids = photosOf((await upload(owner, orgA, tripA, small)).body).map((p) => p.id);

    const catalog = await request(app).get(`/api/v1/public/organizations/${slug}`);
    expect(catalog.status).toBe(200);
    const published = publicCatalogResponseSchema
      .parse(catalog.body)
      .services.find((s) => s.id === tripA);
    expect(published?.photos.map((p) => p.id)).toEqual(ids);
    expect(published?.photos[0]?.url.startsWith(`${MEDIA_ORIGIN}/i/`)).toBe(true);

    const off = buildTestApp({ db, imageStorage: null });
    const hidden = await request(off.app).get(`/api/v1/public/organizations/${slug}`);
    const without = publicCatalogResponseSchema
      .parse(hidden.body)
      .services.find((s) => s.id === tripA);
    expect(without?.photos).toEqual([]);
  });
});

describe('photos kept in memory', () => {
  it('are served by the API for local development, and nothing else is', async () => {
    const tripA = await trip(orgA);
    const [photo] = photosOf((await upload(owner, orgA, tripA, small)).body);
    const { key } = await db.image.findUniqueOrThrow({ where: { id: photo!.id } });
    const res = await request(app).get(`/api/media/${key}`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('image/webp');
    expect((await sharp(res.body as Buffer).metadata()).format).toBe('webp');

    for (const path of [
      `/api/media/i/${randomUUID()}.webp`,
      '/api/media/i/..%2F..%2Fpackage.json',
      `/api/media/${key.replace('.webp', '.png')}`,
    ]) {
      expect((await request(app).get(path)).status, path).toBe(404);
    }
    // Not served when photos are off or on R2.
    const off = buildTestApp({ db, imageStorage: null });
    expect((await request(off.app).get(`/api/media/${key}`)).status).toBe(404);
  });
});

describe('rate limit', () => {
  it('refuses a user past 60 uploads in 10 minutes', async () => {
    const limited = buildTestApp({ db, imageStorage: storage });
    // A trip that does not exist answers fast, and still counts.
    const path = photosPath(orgA, randomUUID());
    const send = () =>
      request(limited.app)
        .post(path)
        .set('cookie', admin.cookie)
        .set('origin', WEB_ORIGIN)
        .attach('photo', small, 'a.jpg');
    for (let i = 0; i < 60; i += 1) expect((await send()).status).toBe(404);
    const res = await send();
    expect(res.status).toBe(429);
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
  }, 30_000);
});

describe('sweepUnusedImages', () => {
  it('deletes images unattached for a day, and keeps the rest', async () => {
    const sweepStorage: MemoryImageStorage = createMemoryImageStorage(MEDIA_ORIGIN);
    // Long ago, so the sweep reaches only these rows of the shared database.
    const now = new Date('2000-01-02T12:00:00Z');
    const dayAgo = new Date('2000-01-01T11:00:00Z');
    const make = async (createdAt: Date) => {
      const key = newImageKey();
      await sweepStorage.put(key, new Uint8Array([1]), 'image/webp');
      return db.image.create({
        data: { organizationId: orgB, key, width: 1, height: 1, bytes: 1, createdAt },
      });
    };
    const stale = await make(dayAgo);
    const fresh = await make(now);
    const attached = await make(dayAgo);
    await db.servicePhoto.create({
      data: {
        organizationId: orgB,
        serviceId: await trip(orgB),
        imageId: attached.id,
        position: 0,
      },
    });

    const report = await sweepUnusedImages(db, sweepStorage, now);
    expect(report.failed).toBe(0);
    expect(report.deleted).toBe(1);
    expect(await db.image.findUnique({ where: { id: stale.id } })).toBeNull();
    expect(sweepStorage.objects.has(stale.key)).toBe(false);
    expect(await db.image.findUnique({ where: { id: fresh.id } })).not.toBeNull();
    expect(await db.image.findUnique({ where: { id: attached.id } })).not.toBeNull();
    expect(sweepStorage.objects.has(attached.key)).toBe(true);
  });
});

describe('photos on the Booking page plan (ADR-0017, amended 2026-12-15)', () => {
  it('refuses adding or reordering photos, but lets the business remove saved ones', async () => {
    const serviceId = await trip(orgA);
    const added = await upload(owner, orgA, serviceId, small);
    expect(added.status).toBe(201);
    const [photo] = photosOf(added.body);
    await db.organization.update({ where: { id: orgA }, data: { plan: 'BOOKING_PAGE' } });
    try {
      const send = (method: 'put' | 'delete', path: string, body: object = {}) =>
        request(app)
          [method](`${photosPath(orgA, serviceId)}${path}`)
          .set('cookie', owner.cookie)
          .set('origin', WEB_ORIGIN)
          .send(body);
      for (const res of [
        await upload(owner, orgA, serviceId, small),
        await send('put', '', { imageIds: [photo!.id] }),
      ]) {
        expect(res.status).toBe(403);
        expect((res.body as { error: { message: string } }).error.message).toBe(
          NEEDS_WEBSITE_PLAN_FOR_PHOTOS,
        );
      }
      // The dashboard still lists what was saved, so it can be removed.
      expect(photosOf((await list(owner, orgA, serviceId)).body)).toHaveLength(1);
      const removed = await send('delete', `/${photo!.id}`);
      expect(removed.status).toBe(200);
      expect(photosOf(removed.body)).toEqual([]);
    } finally {
      await db.organization.update({ where: { id: orgA }, data: { plan: 'WEBSITE' } });
    }
  });
});
