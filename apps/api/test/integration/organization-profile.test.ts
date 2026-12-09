import { randomUUID } from 'node:crypto';
import { createCredentialUser } from '@agova/auth';
import {
  EMPTY_ORGANIZATION_PROFILE,
  organizationProfileResponseSchema,
  publicCatalogResponseSchema,
} from '@agova/validation';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createOrganization } from '../../src/organizations/service';
import { buildTestApp, nextClientIp, WEB_ORIGIN } from '../helpers';
import { integrationDb } from './db';

// Public page settings (owner decision, 2026-12-08) against real PostgreSQL.
//   Org A: owner, admin, staff.   Org B: ownerB.   outsider: no organization.
const db = integrationDb();
const { app, auth, logs } = buildTestApp({ db });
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
let orgA: string;
let orgB: string;
const slugA = `profile-${short}`;
const nameA = `Profile A ${tag}`;

beforeAll(async () => {
  [owner, admin, staff, ownerB, outsider] = (await Promise.all(
    ['owner', 'admin', 'staff', 'ownerb', 'outsider'].map(person),
  )) as [Person, Person, Person, Person, Person];
  orgA = (
    await createOrganization(db, {
      name: nameA,
      timezone: 'Asia/Manila',
      slug: slugA,
      ownerUserId: owner.id,
    })
  ).id;
  orgB = (
    await createOrganization(db, {
      name: `Profile B ${tag}`,
      timezone: 'UTC',
      ownerUserId: ownerB.id,
    })
  ).id;
  orgIds.push(orgA, orgB);
  await db.membership.createMany({
    data: [
      { organizationId: orgA, userId: admin.id, role: 'ADMIN' },
      { organizationId: orgA, userId: staff.id, role: 'STAFF' },
    ],
  });
});

afterAll(async () => {
  await db.organization.deleteMany({ where: { id: { in: orgIds } } });
  await db.user.deleteMany({ where: { email: { in: userEmails } } });
  await db.$disconnect();
});

const get = (who: Person, org = orgA) =>
  request(app).get(`/api/v1/organizations/${org}/profile`).set('cookie', who.cookie);
const put = (who: Person, body: object, org = orgA, origin = WEB_ORIGIN) =>
  request(app)
    .put(`/api/v1/organizations/${org}/profile`)
    .set('origin', origin)
    .set('cookie', who.cookie)
    .send(body);

const settings = {
  contactPhone: '+63 917 123 4567',
  contactEmail: 'Hello@Island.Example',
  slogan: 'Island hopping since 2010',
  description: 'Small groups.\nLocal guides.',
  address: 'Corong-Corong, El Nido, Palawan',
  mapsUrl: 'https://maps.app.goo.gl/abc123',
  facebookUrl: 'https://www.facebook.com/islandtours',
  instagramUrl: 'https://www.instagram.com/islandtours',
  // Stored in the parsed, normal form: what was checked is what guests get.
  websiteUrl: 'https://islandtours.example/',
  whatsappPhone: '0917 123 4567',
  viberPhone: '0917 123 4567',
  cancellationPolicy: 'Free cancellation up to 24 hours before departure.',
  whatToBring: 'Swimwear, sunscreen, water.',
};

describe('reading the settings', () => {
  it('shows every member an empty profile before anything is saved', async () => {
    for (const who of [owner, admin, staff]) {
      const res = await get(who);
      expect(res.status).toBe(200);
      expect(organizationProfileResponseSchema.parse(res.body)).toEqual({
        name: nameA,
        profile: EMPTY_ORGANIZATION_PROFILE,
      });
    }
  });

  it('is not found for outsiders and for another organization’s owner', async () => {
    expect((await get(outsider)).status).toBe(404);
    expect((await get(ownerB)).status).toBe(404);
  });
});

describe('saving the settings', () => {
  it('lets an admin save them, trimmed, with the email lowercased; the log names fields only', async () => {
    const res = await put(admin, { name: nameA, ...settings });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const body = organizationProfileResponseSchema.parse(res.body);
    expect(body.profile).toEqual({ ...settings, contactEmail: 'hello@island.example' });
    expect((await get(staff)).body).toEqual(body);
    const line = logs()
      .split('\n')
      .find((l) => l.includes('"organization.profile_updated"'))!;
    expect(line).toContain('"contactPhone"');
    expect(line).not.toContain('917 123');
    expect(line).not.toContain('Island hopping');
  });

  it('clears a field sent empty, and keeps a second save idempotent', async () => {
    const res = await put(owner, { name: nameA, ...settings, slogan: '', whatToBring: '  ' });
    expect(res.status).toBe(200);
    const { profile } = organizationProfileResponseSchema.parse(res.body);
    expect(profile.slogan).toBeNull();
    expect(profile.whatToBring).toBeNull();
    expect(profile.contactPhone).toBe(settings.contactPhone);
    const again = await put(owner, { name: nameA, ...settings, slogan: '', whatToBring: '' });
    expect(again.body).toEqual(res.body);
  });

  it('refuses staff, outsiders and another organization’s owner', async () => {
    expect((await put(staff, { name: nameA, ...settings })).status).toBe(403);
    expect((await put(outsider, { name: nameA, ...settings })).status).toBe(404);
    expect((await put(ownerB, { name: nameA, ...settings })).status).toBe(404);
  });

  it('refuses invalid settings, unknown fields and cross-site requests, saving nothing', async () => {
    const before = (await get(owner)).body as unknown;
    const bad = [
      { name: nameA, facebookUrl: 'https://facebook.com.evil.example/x' },
      { name: nameA, websiteUrl: 'http://islandtours.example' },
      { name: nameA, facebookUrl: 'https://www.facebook.com\\@evil.example/' },
      { name: nameA, facebookUrl: 'https:facebook.com/x' },
      { name: nameA, slogan: 'one\ntwo' },
      { name: nameA, logoUrl: 'https://x.example/logo.png' },
      { name: '' },
    ];
    for (const body of bad) {
      const res = await put(owner, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    expect((await put(owner, { name: nameA }, orgA, 'https://evil.example')).status).toBe(403);
    expect((await get(owner)).body).toEqual(before);
  });
});

describe('the business name (owner decision, 2026-12-08)', () => {
  it('can be changed by the owner; the public address stays the same', async () => {
    const renamed = `Renamed ${tag}`;
    const res = await put(owner, { name: renamed, ...settings });
    expect(res.status).toBe(200);
    expect(organizationProfileResponseSchema.parse(res.body).name).toBe(renamed);
    const row = await db.organization.findUniqueOrThrow({ where: { id: orgA } });
    expect(row).toMatchObject({ name: renamed, slug: slugA });
    const line = logs()
      .split('\n')
      .find((l) => l.includes('"changed":["name"'))!;
    // An operator can trace a rename: both names are logged (security review).
    expect(line).toContain(`"previousName":"${nameA}"`);
    expect(line).toContain(`"name":"${renamed}"`);
    await put(owner, { name: nameA, ...settings });
  });

  it('cannot be changed by an admin, and nothing else is saved with the attempt', async () => {
    const before = (await get(owner)).body as unknown;
    const res = await put(admin, { name: `Admin rename ${tag}`, ...settings, slogan: 'Changed' });
    expect(res.status).toBe(403);
    expect((res.body as { error: { message: string } }).error.message).toBe(
      'Only the owner can change the business name.',
    );
    expect((await get(owner)).body).toEqual(before);
  });
});

describe('names that look like Kumpas (owner decision, 2026-12-08)', () => {
  it('cannot be chosen, and nothing else is saved with the attempt', async () => {
    const before = (await get(owner)).body as unknown;
    for (const name of [`KUMPA5 Support ${short}`, `AG0VA Support ${short}`]) {
      const res = await put(owner, { name, ...settings, slogan: 'X' });
      expect(res.status, name).toBe(400);
      expect((res.body as { error: { message: string } }).error.message).toBe(
        'Choose a name that does not look like Kumpas.',
      );
    }
    expect((await get(owner)).body).toEqual(before);
  });

  it('do not stop a business that already has one from saving its settings', async () => {
    const operatorName = `Agova Demo ${tag}`;
    await db.organization.update({ where: { id: orgA }, data: { name: operatorName } });
    const res = await put(admin, { name: operatorName, ...settings });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    await db.organization.update({ where: { id: orgA }, data: { name: nameA } });
  });
});

describe('the public page', () => {
  it('carries the settings in the public catalog', async () => {
    await put(owner, { name: nameA, ...settings });
    const res = await request(app)
      .get(`/api/v1/public/organizations/${slugA}`)
      .set('x-forwarded-for', nextClientIp());
    expect(res.status).toBe(200);
    const { organization } = publicCatalogResponseSchema.parse(res.body);
    expect(organization.name).toBe(nameA);
    expect(organization.profile).toEqual({ ...settings, contactEmail: 'hello@island.example' });
  });
});

describe('database checks', () => {
  it('refuses a link that is not https and an empty string, whatever the API does', async () => {
    await expect(
      db.organizationProfile.update({
        where: { organizationId: orgA },
        data: { websiteUrl: 'http://islandtours.example' },
      }),
    ).rejects.toThrow();
    await expect(
      db.organizationProfile.update({ where: { organizationId: orgA }, data: { slogan: '' } }),
    ).rejects.toThrow();
  });
});
