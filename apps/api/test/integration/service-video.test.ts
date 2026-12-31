import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createCredentialUser } from '@agova/auth';
import {
  errorResponseSchema,
  publicCatalogResponseSchema,
  serviceVideoResponseSchema,
} from '@agova/validation';
import sharp from 'sharp';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { NOT_OUR_VIDEO } from '../../src/media/mp4';
import { IMAGE_IN_USE, discardImage, sweepUnusedImages } from '../../src/media/photos';
import {
  createMemoryImageStorage,
  ImageStorageError,
  newVideoKey,
  type ImageStorage,
} from '../../src/media/storage';
import { POSTER_TOO_LARGE, VIDEO_TOO_LARGE } from '../../src/media/upload';
import { NEEDS_WEBSITE_PLAN_FOR_VIDEO, VIDEOS_OFF } from '../../src/media/video-routes';
import { POSTER_WRONG_SHAPE, sweepUnusedVideos } from '../../src/media/videos';
import { createOrganization } from '../../src/organizations/service';
import { buildTestApp, MEDIA_ORIGIN, nextClientIp, WEB_ORIGIN } from '../helpers';
import { integrationDb } from './db';

// A trip's highlight video (ADR-0018 decision 9) against real PostgreSQL, kept in memory.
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
      name: `VA ${tag}`,
      timezone: 'Asia/Manila',
      ownerUserId: owner.id,
    })
  ).id;
  orgB = (
    await createOrganization(db, {
      name: `VB ${tag}`,
      timezone: 'Asia/Manila',
      ownerUserId: ownerB.id,
    })
  ).id;
  orgIds.push(orgA, orgB);
  // Videos need the Website plan; the plan has its own test below.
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

const videoPath = (org: string, serviceId: string) =>
  `/api/v1/organizations/${org}/services/${serviceId}/video`;

const fixture = (name: string) => readFileSync(new URL(`../fixtures/${name}`, import.meta.url));
const clip = fixture('highlight.mp4');
const poster = (background: string, width = 720, height = 1280) =>
  sharp({ create: { width, height, channels: 3, background } })
    .jpeg()
    .toBuffer();
let still: Buffer;
let otherStill: Buffer;
beforeAll(async () => {
  [still, otherStill] = await Promise.all([poster('#0e7490'), poster('#c2410c')]);
});

function save(
  who: Person,
  org: string,
  serviceId: string,
  files: { video?: Buffer; poster?: Buffer } = {},
  target = app,
) {
  return request(target)
    .post(videoPath(org, serviceId))
    .set('cookie', who.cookie)
    .set('origin', WEB_ORIGIN)
    .attach('video', files.video ?? clip, 'v.mp4')
    .attach('poster', files.poster ?? still, 'p.jpg');
}
const see = (who: Person, org: string, serviceId: string) =>
  request(app).get(videoPath(org, serviceId)).set('cookie', who.cookie);
const remove = (who: Person, org: string, serviceId: string) =>
  request(app)
    .delete(videoPath(org, serviceId))
    .set('cookie', who.cookie)
    .set('origin', WEB_ORIGIN);
const changePoster = (who: Person, org: string, serviceId: string, videoId: string, file: Buffer) =>
  request(app)
    .put(`${videoPath(org, serviceId)}/${videoId}/poster`)
    .set('cookie', who.cookie)
    .set('origin', WEB_ORIGIN)
    .attach('poster', file, 'p.jpg');

const videoOf = (body: unknown) => serviceVideoResponseSchema.parse(body).video;
const messageOf = (body: unknown) => errorResponseSchema.parse(body).error.message;
/** Everything stored for org A: rows and objects, to see that nothing is left behind. */
const stored = async () => ({
  videos: await db.video.count({ where: { organizationId: orgA } }),
  images: await db.image.count({ where: { organizationId: orgA } }),
  objects: storage.objects.size,
});

let tripA: string;
beforeEach(async () => {
  tripA = await trip(orgA);
});

describe('saving a video', () => {
  it('stores the video and its picture, and answers with both', async () => {
    expect(videoOf((await see(owner, orgA, tripA)).body)).toBeNull();
    const res = await save(owner, orgA, tripA);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const video = videoOf(res.body);
    expect(video).toMatchObject({
      durationMs: 2000,
      bytes: clip.byteLength,
      poster: { width: 720, height: 1280 },
    });
    expect(video?.url.startsWith(`${MEDIA_ORIGIN}/v/`)).toBe(true);
    const row = await db.video.findUniqueOrThrow({ where: { id: video!.id } });
    expect(row).toMatchObject({ organizationId: orgA, uploadedById: owner.id });
    const object = storage.objects.get(row.key);
    expect(object?.contentType).toBe('video/mp4');
    expect(Buffer.from(object!.body).equals(clip)).toBe(true);
    // The picture is a clean copy, like any photo.
    const image = await db.image.findUniqueOrThrow({ where: { id: video!.poster.id } });
    expect(storage.objects.get(image.key)?.contentType).toBe('image/webp');
  });

  it('lets owners and admins change it, and every member see it', async () => {
    expect((await save(staff, orgA, tripA)).status).toBe(403);
    const { id } = videoOf((await save(admin, orgA, tripA)).body)!;
    expect(videoOf((await see(staff, orgA, tripA)).body)?.id).toBe(id);
    expect((await changePoster(staff, orgA, tripA, id, still)).status).toBe(403);
    expect((await remove(staff, orgA, tripA)).status).toBe(403);
    const file = `${videoPath(orgA, tripA)}/file`;
    expect((await request(app).get(file).set('cookie', staff.cookie)).status).toBe(403);
    expect(videoOf((await see(owner, orgA, tripA)).body)?.id).toBe(id);
  });

  it("keeps one business out of another's trips", async () => {
    const { id } = videoOf((await save(owner, orgA, tripA)).body)!;
    const file = `${videoPath(orgA, tripA)}/file`;
    for (const who of [outsider, ownerB]) {
      expect((await save(who, orgA, tripA)).status).toBe(404);
      expect((await see(who, orgA, tripA)).status).toBe(404);
      expect((await remove(who, orgA, tripA)).status).toBe(404);
      expect((await changePoster(who, orgA, tripA, id, still)).status).toBe(404);
      expect((await request(app).get(file).set('cookie', who.cookie)).status).toBe(404);
    }
    // A member of B naming A's trip, or A's video, under B.
    expect((await save(ownerB, orgB, tripA)).status).toBe(404);
    expect((await see(ownerB, orgB, tripA)).status).toBe(404);
    expect((await remove(ownerB, orgB, tripA)).status).toBe(404);
    await save(ownerB, orgB, tripB);
    expect((await changePoster(ownerB, orgB, tripB, id, still)).status).toBe(404);
    const foreign = `${videoPath(orgB, tripA)}/file`;
    expect((await request(app).get(foreign).set('cookie', ownerB.cookie)).status).toBe(404);
    expect(videoOf((await see(owner, orgA, tripA)).body)?.id).toBe(id);
    // The database refuses the mix as well.
    const theirs = await db.serviceVideo.findFirstOrThrow({ where: { organizationId: orgB } });
    await expect(
      db.serviceVideo.update({ where: { id: theirs.id }, data: { videoId: id } }),
    ).rejects.toThrow();
  });

  it('replaces the video a trip had, and deletes the old one', async () => {
    const first = videoOf((await save(owner, orgA, tripA)).body)!;
    const before = await stored();
    const second = videoOf((await save(owner, orgA, tripA, { poster: otherStill })).body)!;
    expect(second.id).not.toBe(first.id);
    expect(await stored()).toEqual(before);
    expect(await db.video.findUnique({ where: { id: first.id } })).toBeNull();
    expect(await db.image.findUnique({ where: { id: first.poster.id } })).toBeNull();
  });

  it('keeps one video when two are saved at once', async () => {
    const before = await stored();
    const raced = await Promise.all([1, 2, 3].map(() => save(owner, orgA, tripA)));
    expect(raced.map((r) => r.status)).toEqual([201, 201, 201]);
    expect(await db.serviceVideo.count({ where: { serviceId: tripA } })).toBe(1);
    expect(await stored()).toEqual({
      videos: before.videos + 1,
      images: before.images + 1,
      objects: before.objects + 2,
    });
  });

  it('refuses what is not a prepared video with its picture, and keeps nothing', async () => {
    const before = await stored();
    const refused: [{ video?: Buffer; poster?: Buffer }, string | null][] = [
      [{ video: fixture('phone-clip.mp4') }, NOT_OUR_VIDEO],
      [{ video: still }, NOT_OUR_VIDEO],
      [{ video: Buffer.alloc(10 * 1024 * 1024 + 1) }, VIDEO_TOO_LARGE],
      [{ poster: Buffer.alloc(512 * 1024 + 1) }, POSTER_TOO_LARGE],
      [{ poster: await poster('#fff', 1280, 720) }, POSTER_WRONG_SHAPE],
      [{ poster: clip }, null],
    ];
    for (const [files, message] of refused) {
      const res = await save(owner, orgA, tripA, files);
      expect(res.status, message ?? '').toBe(400);
      if (message) expect(messageOf(res.body)).toBe(message);
    }
    const post = () =>
      request(app)
        .post(videoPath(orgA, tripA))
        .set('cookie', owner.cookie)
        .set('origin', WEB_ORIGIN);
    expect((await post().attach('video', clip, 'v.mp4')).status).toBe(400);
    expect((await post().attach('poster', still, 'p.jpg')).status).toBe(400);
    expect((await post().send({ video: 'x' })).status).toBe(400);
    const extra = await post()
      .attach('video', clip, 'v.mp4')
      .attach('video', clip, 'v.mp4')
      .attach('poster', still, 'p.jpg');
    expect(extra.status).toBe(400);
    expect(await stored()).toEqual(before);
    expect(videoOf((await see(owner, orgA, tripA)).body)).toBeNull();
  });

  it('refuses an upload from another site (CSRF)', async () => {
    const res = await request(app)
      .post(videoPath(orgA, tripA))
      .set('cookie', owner.cookie)
      .set('origin', 'https://evil.example')
      .attach('video', clip, 'v.mp4')
      .attach('poster', still, 'p.jpg');
    expect(res.status).toBe(403);
  });
});

describe('the frame shown before it plays', () => {
  it('changes the picture and keeps the video', async () => {
    const saved = videoOf((await save(owner, orgA, tripA)).body)!;
    const file = await request(app)
      .get(`${videoPath(orgA, tripA)}/file`)
      .set('cookie', admin.cookie);
    expect(file.status).toBe(200);
    expect(file.headers['content-type']).toBe('video/mp4');
    expect(file.headers['cache-control']).toBe('private, no-store');
    expect((file.body as Buffer).equals(clip)).toBe(true);

    const res = await changePoster(admin, orgA, tripA, saved.id, otherStill);
    expect(res.status).toBe(200);
    const next = videoOf(res.body)!;
    expect(next).toMatchObject({ id: saved.id, url: saved.url });
    expect(next.poster.id).not.toBe(saved.poster.id);
    expect(await db.image.findUnique({ where: { id: saved.poster.id } })).toBeNull();
  });

  it('refuses a frame of a video since replaced', async () => {
    const first = videoOf((await save(owner, orgA, tripA)).body)!;
    const second = videoOf((await save(owner, orgA, tripA)).body)!;
    const before = await stored();
    expect((await changePoster(owner, orgA, tripA, first.id, otherStill)).status).toBe(404);
    expect(videoOf((await see(owner, orgA, tripA)).body)?.poster.id).toBe(second.poster.id);
    expect(await stored()).toEqual(before);
  });
});

describe('removing a video', () => {
  it('deletes the video and its picture; removing again changes nothing', async () => {
    const before = await stored();
    await save(owner, orgA, tripA);
    const res = await remove(admin, orgA, tripA);
    expect(res.status).toBe(200);
    expect(videoOf(res.body)).toBeNull();
    expect(await stored()).toEqual(before);
    expect((await remove(admin, orgA, tripA)).status).toBe(200);
  });

  it('off the Website plan, only removing is allowed', async () => {
    const { id } = videoOf((await save(owner, orgA, tripA)).body)!;
    await db.organization.update({ where: { id: orgA }, data: { plan: 'BOOKING_PAGE' } });
    try {
      for (const res of [
        await save(owner, orgA, tripA),
        await changePoster(owner, orgA, tripA, id, still),
      ]) {
        expect(res.status).toBe(403);
        expect(messageOf(res.body)).toBe(NEEDS_WEBSITE_PLAN_FOR_VIDEO);
      }
      expect(videoOf((await see(owner, orgA, tripA)).body)?.id).toBe(id);
      expect((await remove(owner, orgA, tripA)).status).toBe(200);
    } finally {
      await db.organization.update({ where: { id: orgA }, data: { plan: 'WEBSITE' } });
    }
  });
});

describe('what guests get', () => {
  it('carries the video of a published trip, on the Website plan and with storage only', async () => {
    const slug = `video-${tag.slice(0, 8)}`;
    await db.organization.update({ where: { id: orgA }, data: { slug } });
    await db.service.update({ where: { id: tripA }, data: { status: 'PUBLISHED' } });
    const saved = videoOf((await save(owner, orgA, tripA)).body);
    const shown = async (target = app) => {
      const res = await request(target)
        .get(`/api/v1/public/organizations/${slug}`)
        .set('x-forwarded-for', nextClientIp());
      expect(res.status).toBe(200);
      return publicCatalogResponseSchema.parse(res.body).services.find((s) => s.id === tripA);
    };
    expect((await shown())?.video).toEqual(saved);
    expect((await shown(buildTestApp({ db, imageStorage: null }).app))?.video).toBeNull();
    await db.organization.update({ where: { id: orgA }, data: { plan: 'BOOKING_PAGE' } });
    try {
      expect((await shown())?.video).toBeNull();
    } finally {
      await db.organization.update({ where: { id: orgA }, data: { plan: 'WEBSITE' } });
    }
  });
});

describe('when storage fails or is off', () => {
  it('keeps the video a trip had when storing a new one fails', async () => {
    const first = videoOf((await save(owner, orgA, tripA)).body)!;
    const before = await stored();
    const failing: ImageStorage = {
      ...storage,
      put: (key, body, type) =>
        type === 'video/mp4'
          ? Promise.reject(new ImageStorageError('put', 403))
          : storage.put(key, body, type),
    };
    const broken = buildTestApp({ db, imageStorage: failing });
    expect((await save(owner, orgA, tripA, {}, broken.app)).status).toBe(500);
    expect(videoOf((await see(owner, orgA, tripA)).body)?.id).toBe(first.id);
    expect(await stored()).toEqual(before);
  });

  it('shows none and refuses uploads when storage is off', async () => {
    const off = buildTestApp({ db, imageStorage: null });
    const seen = await request(off.app).get(videoPath(orgA, tripA)).set('cookie', owner.cookie);
    expect(videoOf(seen.body)).toBeNull();
    const res = await save(owner, orgA, tripA, {}, off.app);
    expect(res.status).toBe(503);
    expect(messageOf(res.body)).toBe(VIDEOS_OFF);
  });
});

describe('videos kept in memory', () => {
  it('are served by the API for local development, whole or in part', async () => {
    const { id } = videoOf((await save(owner, orgA, tripA)).body)!;
    const { key } = await db.video.findUniqueOrThrow({ where: { id } });
    const whole = await request(app).get(`/api/media/${key}`);
    expect(whole.status).toBe(200);
    expect(whole.headers['content-type']).toBe('video/mp4');
    const part = await request(app).get(`/api/media/${key}`).set('range', 'bytes=4-7');
    expect(part.status).toBe(206);
    expect(part.headers['content-range']).toBe(`bytes 4-7/${clip.byteLength}`);
    expect((part.body as Buffer).toString('latin1')).toBe('ftyp');
    expect((await request(app).get(`/api/media/v/${randomUUID()}.webp`)).status).toBe(404);
  });
});

describe('the sweep', () => {
  it('deletes videos no trip has used for a day, and never a picture a video shows', async () => {
    const mine = createMemoryImageStorage(MEDIA_ORIGIN);
    // Long ago, so the sweep reaches only these rows of the shared database.
    const now = new Date('2000-02-02T12:00:00Z');
    const dayAgo = new Date('2000-02-01T11:00:00Z');
    const make = async (createdAt: Date) => {
      const key = newVideoKey();
      await mine.put(key, clip, 'video/mp4');
      return db.video.create({
        data: { organizationId: orgB, key, durationMs: 2000, bytes: 1, createdAt },
      });
    };
    const [stale, fresh] = [await make(dayAgo), await make(now)];
    const used = videoOf((await save(owner, orgA, tripA)).body)!;
    await db.video.update({ where: { id: used.id }, data: { createdAt: dayAgo } });
    const image = await db.image.update({
      where: { id: used.poster.id },
      data: { createdAt: dayAgo },
    });

    expect(await sweepUnusedVideos(db, mine, now)).toEqual({ deleted: 1, failed: 0 });
    expect(mine.objects.has(stale.key)).toBe(false);
    expect(await db.video.findUnique({ where: { id: stale.id } })).toBeNull();
    expect(await db.video.findUnique({ where: { id: fresh.id } })).not.toBeNull();
    await sweepUnusedImages(db, storage, now);
    await expect(discardImage(db, storage, image)).rejects.toThrow(IMAGE_IN_USE);
    expect(videoOf((await see(owner, orgA, tripA)).body)?.poster.id).toBe(image.id);
  });
});
