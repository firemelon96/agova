import { randomUUID } from 'node:crypto';
import { createCredentialUser } from '@agova/auth';
import {
  closedDateResponseSchema,
  closedDatesResponseSchema,
  errorResponseSchema,
  SERVICE_LIMIT_DEFAULT,
  SERVICES_PER_ORGANIZATION_MAX,
  organizationResponseSchema,
  serviceResponseSchema,
  servicesResponseSchema,
  type Service,
} from '@agova/validation';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DATE_HAS_BOOKINGS } from '../../src/catalog/closed-dates';
import {
  FEATURE_NEEDS_PUBLISHED,
  NEEDS_WEBSITE_PLAN_FOR_DETAILS,
  serviceLimitReached,
  TOUR_SHAPE_LOCKED,
} from '../../src/catalog/services';
import { fromLocal, toLocal } from '../../src/departures/local-time';
import { createOrganization, setOrganizationServiceLimit } from '../../src/organizations/service';
import { buildTestApp, nextClientIp, WEB_ORIGIN } from '../helpers';
import { integrationDb } from './db';

// Service catalog (ADR-0004, booking slice 1) against real PostgreSQL.
//   Org A: owner, admin, staff.   Org B: ownerB.   outsider: no organization.
const db = integrationDb();
const { app, auth, logs } = buildTestApp({ db });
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

beforeAll(async () => {
  [owner, admin, staff, ownerB, outsider] = (await Promise.all(
    ['owner', 'admin', 'staff', 'ownerb', 'outsider'].map(person),
  )) as [Person, Person, Person, Person, Person];
  orgA = (
    await createOrganization(db, {
      name: `A ${tag}`,
      timezone: 'Asia/Manila',
      ownerUserId: owner.id,
    })
  ).id;
  orgB = (
    await createOrganization(db, {
      name: `B ${tag}`,
      timezone: 'UTC',
      currency: 'USD',
      ownerUserId: ownerB.id,
    })
  ).id;
  orgIds.push(orgA, orgB);
  // Trip descriptions, photos and package details need the Website plan (ADR-0017, amended
  // 2026-12-15); these tests are about everything else, and the plan has its own tests. They
  // create many services, so the pilot's service limit is raised; it has its own tests too.
  await db.organization.updateMany({
    where: { id: { in: [orgA, orgB] } },
    data: { plan: 'WEBSITE', serviceLimit: SERVICES_PER_ORGANIZATION_MAX },
  });

  await db.membership.createMany({
    data: [
      { organizationId: orgA, userId: admin.id, role: 'ADMIN' },
      { organizationId: orgA, userId: staff.id, role: 'STAFF' },
    ],
  });
});

afterAll(async () => {
  // Bookings keep their departures (ON DELETE RESTRICT), so they go first.
  await db.booking.deleteMany({ where: { organizationId: { in: orgIds } } });
  await db.organization.deleteMany({ where: { id: { in: orgIds } } });
  await db.user.deleteMany({ where: { email: { in: userEmails } } });
  await db.$disconnect();
});

const base = (org: string) => `/api/v1/organizations/${org}/services`;

const islandTour = {
  name: 'Tour A: Lagoons',
  description: 'Big Lagoon, Secret Lagoon, Shimizu Island.\nLunch included.',
  durationMinutes: 480,
  defaultCapacity: 20,
  adultPrice: 140000,
  childPrice: 100000,
  infantPrice: 0,
  privatePrice: 900000,
};

function get(who: Person, path = '', org = orgA) {
  return request(app)
    .get(`${base(org)}${path}`)
    .set('cookie', who.cookie);
}
function write(
  method: 'post' | 'patch' | 'put' | 'delete',
  who: Person,
  path: string,
  body: object = {},
  org = orgA,
) {
  return request(app)
    [method](`${base(org)}${path}`)
    .set('origin', WEB_ORIGIN)
    .set('cookie', who.cookie)
    .send(body);
}
async function create(who: Person, body: object = islandTour, org = orgA): Promise<Service> {
  const res = await write('post', who, '', body, org);
  expect(res.status).toBe(201);
  return serviceResponseSchema.parse(res.body).service;
}
function errorOf(res: request.Response) {
  return errorResponseSchema.parse(res.body).error;
}

describe('creating services', () => {
  it('lets the owner and admins create a draft with prices in minor units', async () => {
    const service = await create(admin);
    expect(service).toMatchObject({
      ...islandTour,
      status: 'DRAFT',
      confirmationMode: 'INSTANT',
      fees: [],
    });
    const minimal = await create(owner, {
      name: '  Sunset cruise ',
      durationMinutes: 120,
      defaultCapacity: 12,
      adultPrice: 150000,
    });
    expect(minimal).toMatchObject({
      name: 'Sunset cruise',
      description: '',
      childPrice: null,
      infantPrice: null,
      privatePrice: null,
      depositPercent: null,
    });
    const withDeposit = await create(owner, { ...islandTour, depositPercent: 30 });
    expect(withDeposit.depositPercent).toBe(30);
  });

  it('refuses staff (403) and other organizations (404)', async () => {
    const asStaff = await write('post', staff, '', islandTour);
    expect(asStaff.status).toBe(403);
    expect(errorOf(asStaff).code).toBe('FORBIDDEN');
    expect((await write('post', ownerB, '', islandTour)).status).toBe(404);
    expect((await write('post', outsider, '', islandTour)).status).toBe(404);
    expect(await db.service.count({ where: { organizationId: orgA, name: 'x' } })).toBe(0);
  });

  it('refuses a cross-site request before checking anything else', async () => {
    const res = await request(app)
      .post(base(orgA))
      .set('origin', 'https://evil.example')
      .set('cookie', owner.cookie)
      .send(islandTour);
    expect(res.status).toBe(403);
  });

  it.each([
    [{ ...islandTour, name: ' ' }, 'Enter the service name.'],
    [{ ...islandTour, name: 'Tour\nA' }, 'one line'],
    [{ ...islandTour, adultPrice: 1400.5 }, 'whole number of centavos'],
    [{ ...islandTour, adultPrice: -1 }, 'zero or more'],
    [{ ...islandTour, childPrice: 100_000_001 }, 'too large'],
    [{ ...islandTour, defaultCapacity: 0 }, 'at least 1 seat'],
    [{ ...islandTour, defaultCapacity: 501 }, 'at most 500'],
    [{ ...islandTour, durationMinutes: 10081 }, 'at most 7 days'],
    [{ ...islandTour, description: 'a\u0000b' }, 'control and invisible'],
    [{ ...islandTour, description: 'Price \u202E000,1 PHP' }, 'control and invisible'],
    [{ ...islandTour, description: 'Isolate \u2066x\u2069' }, 'control and invisible'],
    [{ ...islandTour, confirmationMode: 'LATER' }, ''],
    [{ ...islandTour, depositPercent: 0 }, 'at least 1%'],
    [{ ...islandTour, depositPercent: 101 }, 'at most 100%'],
    [{ ...islandTour, depositPercent: 12.5 }, 'whole percentage'],
    [{ ...islandTour, depositPercent: '30' }, ''],
  ])('refuses invalid input %#', async (body, message) => {
    const res = await write('post', owner, '', body);
    expect(res.status).toBe(400);
    expect(errorOf(res).message).toContain(message);
  });

  it('stops at the per-organization limit, even under simultaneous requests', async () => {
    const orgC = (
      await createOrganization(db, { name: `C ${tag}`, timezone: 'UTC', ownerUserId: outsider.id })
    ).id;
    orgIds.push(orgC);
    await db.organization.updateMany({ where: { id: { in: [orgC] } }, data: { plan: 'WEBSITE' } });

    // Archived, so the business's own limit (5) leaves room: the ceiling counts them all.
    await db.service.createMany({
      data: Array.from({ length: SERVICES_PER_ORGANIZATION_MAX - 1 }, (_, i) => ({
        ...islandTour,
        name: `Filler ${i}`,
        status: 'ARCHIVED' as const,
        organizationId: orgC,
      })),
    });
    const results = await Promise.all(
      [1, 2, 3].map(() => write('post', outsider, '', islandTour, orgC)),
    );
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    expect(errorOf(results.find((r) => r.status === 409)!).message).toContain('at most 200');
    expect(await db.service.count({ where: { organizationId: orgC } })).toBe(
      SERVICES_PER_ORGANIZATION_MAX,
    );
  });

  it('is backed by database checks', async () => {
    await expect(
      db.service.create({
        data: { ...islandTour, organizationId: orgA, adultPrice: -5 },
      }),
    ).rejects.toThrow();
    await expect(
      db.service.create({ data: { ...islandTour, organizationId: orgA, name: 'a\tb' } }),
    ).rejects.toThrow();
    await expect(
      db.service.create({
        data: { ...islandTour, organizationId: orgA, description: 'a\u202Eb' },
      }),
    ).rejects.toThrow();
    await expect(
      db.service.create({
        data: { ...islandTour, organizationId: orgA, description: 'bell\u0007' },
      }),
    ).rejects.toThrow();
    // Line breaks, tabs and emoji with joiners are fine.
    await db.service.create({
      data: { ...islandTour, organizationId: orgA, description: 'a\r\n\tb 👨\u200D👩\u200D👧' },
    });
  });
});

describe('the service limit (owner decisions 2026-12-19 and 2026-12-27)', () => {
  // A new business is on the Booking page plan, which takes no description.
  const { description: _description, ...trip } = islandTour;

  async function freshBusiness(): Promise<string> {
    const id = (
      await createOrganization(db, {
        name: `Limit ${randomUUID()}`,
        timezone: 'Asia/Manila',
        ownerUserId: outsider.id,
      })
    ).id;
    orgIds.push(id);
    return id;
  }

  it('starts at 50 drafts and published services, shown on the list, even under simultaneous requests', async () => {
    const org = await freshBusiness();
    const list = servicesResponseSchema.parse((await get(outsider, '', org)).body);
    expect(SERVICE_LIMIT_DEFAULT).toBe(50);
    expect(list.serviceLimit).toBe(SERVICE_LIMIT_DEFAULT);

    // One place left, with a published service among the drafts.
    const first = await create(outsider, trip, org);
    await db.service.createMany({
      data: Array.from({ length: SERVICE_LIMIT_DEFAULT - 2 }, (_, i) => ({
        organizationId: org,
        name: `Trip ${i + 2}`,
        durationMinutes: 480,
        defaultCapacity: 20,
        adultPrice: 140000,
      })),
    });
    await write('post', outsider, `/${first.id}/publish`, {}, org);
    const results = await Promise.all([1, 2, 3].map(() => write('post', outsider, '', trip, org)));
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    expect(errorOf(results.find((r) => r.status === 409)!)).toMatchObject({
      code: 'CONFLICT',
      message: serviceLimitReached(SERVICE_LIMIT_DEFAULT),
    });
    expect(await db.service.count({ where: { organizationId: org } })).toBe(SERVICE_LIMIT_DEFAULT);
  });

  it('frees a place when a service is archived, and counts it again when it is published again', async () => {
    const org = await freshBusiness();
    await setOrganizationServiceLimit(db, org, 5);
    const services = await Promise.all([1, 2, 3, 4, 5].map(() => create(outsider, trip, org)));
    const archived = services[0]!;

    expect((await write('post', outsider, `/${archived.id}/archive`, {}, org)).status).toBe(200);
    const sixth = await create(outsider, trip, org);

    const again = await write('post', outsider, `/${archived.id}/publish`, {}, org);
    expect(again.status).toBe(409);
    expect(errorOf(again).message).toBe(serviceLimitReached(5));
    expect((await db.service.findUniqueOrThrow({ where: { id: archived.id } })).status).toBe(
      'ARCHIVED',
    );

    // Publishing a draft takes no new place, and archiving another lets the first come back.
    expect((await write('post', outsider, `/${sixth.id}/publish`, {}, org)).status).toBe(200);
    expect((await write('post', outsider, `/${services[1]!.id}/archive`, {}, org)).status).toBe(
      200,
    );
    expect((await write('post', outsider, `/${archived.id}/publish`, {}, org)).status).toBe(200);
  });

  it('follows each business own limit: raised, lowered below what it has, and not shared', async () => {
    const org = await freshBusiness();
    const other = await freshBusiness();
    await Promise.all([1, 2, 3, 4, 5].map(() => create(outsider, trip, other)));

    expect(await setOrganizationServiceLimit(db, org, 7)).toMatchObject({
      serviceLimit: 7,
      activeServices: 0,
    });
    await Promise.all([1, 2, 3, 4, 5, 6, 7].map(() => create(outsider, trip, org)));
    expect((await write('post', outsider, '', trip, org)).status).toBe(409);
    expect(servicesResponseSchema.parse((await get(outsider, '', org)).body).serviceLimit).toBe(7);

    // Lowered below what it has: everything stays, nothing new until it is under the limit.
    expect(await setOrganizationServiceLimit(db, org, 3)).toMatchObject({
      serviceLimit: 3,
      activeServices: 7,
    });
    expect(await db.service.count({ where: { organizationId: org } })).toBe(7);
    const refused = await write('post', outsider, '', trip, org);
    expect(errorOf(refused).message).toBe(serviceLimitReached(3));

    // The other business kept its own limit and services.
    expect(servicesResponseSchema.parse((await get(outsider, '', other)).body).serviceLimit).toBe(
      SERVICE_LIMIT_DEFAULT,
    );
    expect(await setOrganizationServiceLimit(db, randomUUID(), 5)).toBeNull();
  });

  it('is backed by a database check', async () => {
    const org = await freshBusiness();
    await expect(
      db.organization.update({ where: { id: org }, data: { serviceLimit: 201 } }),
    ).rejects.toThrow();
    await expect(
      db.organization.update({ where: { id: org }, data: { serviceLimit: -1 } }),
    ).rejects.toThrow();
  });
});

describe('fields the client may not set', () => {
  it('ignores id, organizationId and status on create and update', async () => {
    const forcedId = randomUUID();
    const created = await create(admin, {
      ...islandTour,
      id: forcedId,
      organizationId: orgB,
      status: 'PUBLISHED',
    });
    expect(created.id).not.toBe(forcedId);
    expect(created.status).toBe('DRAFT');
    const row = await db.service.findUniqueOrThrow({ where: { id: created.id } });
    expect(row.organizationId).toBe(orgA);

    const res = await write('patch', admin, `/${created.id}`, {
      name: 'Renamed',
      organizationId: orgB,
      status: 'ARCHIVED',
    });
    expect(res.status).toBe(200);
    const after = await db.service.findUniqueOrThrow({ where: { id: created.id } });
    expect(after).toMatchObject({ name: 'Renamed', organizationId: orgA, status: 'DRAFT' });
  });
});

describe('reading services', () => {
  it('lets every member list and read services, staff included', async () => {
    const service = await create(owner, { ...islandTour, name: `Readable ${tag}` });
    for (const who of [owner, admin, staff]) {
      const list = await get(who);
      expect(list.status).toBe(200);
      const { services } = servicesResponseSchema.parse(list.body);
      expect(services.map((s) => s.id)).toContain(service.id);
      const one = await get(who, `/${service.id}`);
      expect(serviceResponseSchema.parse(one.body).service.id).toBe(service.id);
    }
  });

  it('never shows one organization the services of another', async () => {
    const mine = await create(owner);
    const theirs = await create(ownerB, islandTour, orgB);
    const listB = servicesResponseSchema.parse((await get(ownerB, '', orgB)).body).services;
    expect(listB.map((s) => s.id)).toEqual([theirs.id]);
    // Org B's service through org A's path, and the reverse: not found.
    expect((await get(owner, `/${theirs.id}`)).status).toBe(404);
    expect((await get(ownerB, `/${mine.id}`, orgB)).status).toBe(404);
    expect((await get(outsider)).status).toBe(404);
    expect((await get(owner, '/not-a-uuid')).status).toBe(404);
  });
});

describe('changing services', () => {
  it('updates only the fields given', async () => {
    const service = await create(admin);
    const res = await write('patch', admin, `/${service.id}`, {
      adultPrice: 150000,
      privatePrice: null,
      confirmationMode: 'ON_REQUEST',
    });
    expect(res.status).toBe(200);
    const updated = serviceResponseSchema.parse(res.body).service;
    expect(updated).toMatchObject({
      name: islandTour.name,
      adultPrice: 150000,
      childPrice: 100000,
      privatePrice: null,
      confirmationMode: 'ON_REQUEST',
    });
    expect(Date.parse(updated.updatedAt)).toBeGreaterThanOrEqual(Date.parse(service.updatedAt));
    expect((await write('patch', admin, `/${service.id}`, {})).status).toBe(400);
  });

  it('sets and removes the deposit; the database refuses one out of range', async () => {
    const service = await create(admin);
    const set = await write('patch', admin, `/${service.id}`, { depositPercent: 100 });
    expect(serviceResponseSchema.parse(set.body).service.depositPercent).toBe(100);
    const cleared = await write('patch', admin, `/${service.id}`, { depositPercent: null });
    expect(serviceResponseSchema.parse(cleared.body).service.depositPercent).toBeNull();
    expect((await write('patch', staff, `/${service.id}`, { depositPercent: 50 })).status).toBe(
      403,
    );
    await expect(
      db.service.update({ where: { id: service.id }, data: { depositPercent: 0 } }),
    ).rejects.toThrow();
  });

  it('refuses staff and other organizations, and changes nothing', async () => {
    const service = await create(owner);
    expect((await write('patch', staff, `/${service.id}`, { adultPrice: 1 })).status).toBe(403);
    expect((await write('patch', ownerB, `/${service.id}`, { adultPrice: 1 }, orgB)).status).toBe(
      404,
    );
    const row = await db.service.findUniqueOrThrow({ where: { id: service.id } });
    expect(row.adultPrice).toBe(islandTour.adultPrice);
  });

  it('publishes, archives and publishes again; repeating a step changes nothing', async () => {
    const service = await create(owner);
    const statusAfter = async (action: string) => {
      const res = await write('post', admin, `/${service.id}/${action}`);
      expect(res.status).toBe(200);
      return serviceResponseSchema.parse(res.body).service.status;
    };
    expect(await statusAfter('publish')).toBe('PUBLISHED');
    expect(await statusAfter('publish')).toBe('PUBLISHED');
    expect(await statusAfter('archive')).toBe('ARCHIVED');
    expect(await statusAfter('archive')).toBe('ARCHIVED');
    expect(await statusAfter('publish')).toBe('PUBLISHED');
    expect((await write('post', staff, `/${service.id}/archive`)).status).toBe(403);
    expect((await write('post', ownerB, `/${service.id}/archive`, {}, orgB)).status).toBe(404);
    expect((await write('post', outsider, `/${service.id}/publish`)).status).toBe(404);
    expect((await write('post', owner, '/not-a-uuid/publish')).status).toBe(404);
    expect((await write('post', owner, `/${randomUUID()}/archive`)).status).toBe(404);
    expect(logs()).toContain(
      `"event":"service.published","organizationId":"${orgA}","serviceId":"${service.id}"`,
    );
  });
});

describe('the featured trip (ADR-0017 decision 9)', () => {
  const published = async (who = owner, org = orgA) => {
    const service = await create(who, islandTour, org);
    expect((await write('post', who, `/${service.id}/publish`, {}, org)).status).toBe(200);
    return service.id;
  };
  const featuredIn = async (org: string) =>
    (
      await db.service.findMany({
        where: { organizationId: org, featured: true },
        select: { id: true },
      })
    ).map((s) => s.id);

  it('features one trip at a time; repeating a step changes nothing', async () => {
    const [first, second] = [await published(), await published()];
    const other = await published(ownerB, orgB);
    expect((await write('post', ownerB, `/${other}/feature`, {}, orgB)).status).toBe(200);

    const res = await write('post', owner, `/${first}/feature`);
    expect(serviceResponseSchema.parse(res.body).service.featured).toBe(true);
    expect((await write('post', owner, `/${first}/feature`)).status).toBe(200);
    expect(await featuredIn(orgA)).toEqual([first]);

    expect((await write('post', admin, `/${second}/feature`)).status).toBe(200);
    expect(await featuredIn(orgA)).toEqual([second]);
    // Stopping a trip that is not the featured one leaves the featured one alone.
    expect((await write('post', admin, `/${first}/unfeature`)).status).toBe(200);
    expect(await featuredIn(orgA)).toEqual([second]);
    expect((await write('post', admin, `/${second}/unfeature`)).status).toBe(200);
    expect(await featuredIn(orgA)).toEqual([]);
    // Another business's featured trip was never touched.
    expect(await featuredIn(orgB)).toEqual([other]);
  });

  it('refuses drafts and archived trips, and keeps the trip featured before', async () => {
    const kept = await published();
    await write('post', owner, `/${kept}/feature`);
    const draft = await create(owner);
    const res = await write('post', owner, `/${draft.id}/feature`);
    expect(res.status).toBe(409);
    expect(errorOf(res).message).toBe(FEATURE_NEEDS_PUBLISHED);
    expect(await featuredIn(orgA)).toEqual([kept]);
  });

  it('ends when the trip is archived, and does not come back when it is published again', async () => {
    const id = await published();
    await write('post', owner, `/${id}/feature`);
    expect((await write('post', owner, `/${id}/archive`)).status).toBe(200);
    expect(await featuredIn(orgA)).toEqual([]);
    expect((await write('post', owner, `/${id}/publish`)).status).toBe(200);
    expect(await featuredIn(orgA)).toEqual([]);
  });

  it('refuses staff (403) and other organizations (404)', async () => {
    const id = await published();
    expect((await write('post', staff, `/${id}/feature`)).status).toBe(403);
    expect((await write('post', staff, `/${id}/unfeature`)).status).toBe(403);
    expect((await write('post', ownerB, `/${id}/feature`, {}, orgB)).status).toBe(404);
    expect((await write('post', ownerB, `/${id}/feature`)).status).toBe(404);
    expect((await write('post', owner, '/not-a-uuid/feature')).status).toBe(404);
    expect(await featuredIn(orgA)).not.toContain(id);
  });

  it('cannot be set through an ordinary update', async () => {
    const id = await published();
    await write('patch', owner, `/${id}`, { name: 'Renamed', featured: true });
    expect(await featuredIn(orgA)).not.toContain(id);
  });

  it('leaves exactly one when several are chosen at once', async () => {
    const ids = await Promise.all(Array.from({ length: 5 }, () => published()));
    const results = await Promise.all(ids.map((id) => write('post', owner, `/${id}/feature`)));
    expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);
    const left = await featuredIn(orgA);
    expect(left).toHaveLength(1);
    expect(ids).toContain(left[0]);
  });

  it('is backed by database checks', async () => {
    const [first, second] = [await published(), await published()];
    await write('post', owner, `/${first}/feature`);
    await expect(
      db.service.update({ where: { id: second }, data: { featured: true } }),
    ).rejects.toThrow();
    await expect(
      db.service.update({ where: { id: first }, data: { status: 'ARCHIVED' } }),
    ).rejects.toThrow(/service_featured_published/);
  });
});

describe('activity and key facts (ADR-0014 decision 10)', () => {
  it('starts with neither, saves both, and an update leaves them unless given', async () => {
    const plain = await create(owner);
    expect(plain).toMatchObject({ activity: null, keyFacts: [] });
    const facts = ['Open Water licence needed', '3 dives'];
    const service = await create(owner, { ...islandTour, activity: 'DIVING', keyFacts: facts });
    expect(service).toMatchObject({ activity: 'DIVING', keyFacts: facts });

    const renamed = await write('patch', admin, `/${service.id}`, { name: 'Fun dives' });
    expect(serviceResponseSchema.parse(renamed.body).service).toMatchObject({
      name: 'Fun dives',
      activity: 'DIVING',
      keyFacts: facts,
    });
    const cleared = await write('patch', owner, `/${service.id}`, { activity: null, keyFacts: [] });
    expect(serviceResponseSchema.parse(cleared.body).service).toMatchObject({
      activity: null,
      keyFacts: [],
    });
  });

  it('refuses an unknown activity, and too many, empty or long facts', async () => {
    const { id } = await create(owner);
    for (const body of [
      { activity: 'SKYDIVING' },
      { keyFacts: ['1', '2', '3', '4', '5'] },
      { keyFacts: [' '] },
      { keyFacts: ['x'.repeat(61)] },
    ]) {
      expect((await write('patch', owner, `/${id}`, body)).status).toBe(400);
    }
    expect((await write('patch', staff, `/${id}`, { activity: 'DIVING' })).status).toBe(403);
    expect((await write('patch', ownerB, `/${id}`, { activity: 'DIVING' }, orgB)).status).toBe(404);
    await expect(
      db.service.update({ where: { id }, data: { keyFacts: ['1', '2', '3', '4', '5'] } }),
    ).rejects.toThrow(/service_key_facts_check/);
  });
});

describe('fees', () => {
  const fees = [
    { name: 'Environmental fee', amount: 40000, collection: 'PAY_ON_DAY' },
    { name: 'Lunch', amount: 25000, collection: 'INCLUDED' },
  ];

  it('replaces the list in order, and an empty list removes them all', async () => {
    const service = await create(admin);
    const res = await write('put', admin, `/${service.id}/fees`, { fees });
    expect(res.status).toBe(200);
    expect(
      serviceResponseSchema.parse(res.body).service.fees.map(({ id: _id, ...fee }) => fee),
    ).toEqual(fees);

    const reversed = await write('put', admin, `/${service.id}/fees`, {
      fees: [...fees].reverse(),
    });
    expect(serviceResponseSchema.parse(reversed.body).service.fees.map((f) => f.name)).toEqual([
      'Lunch',
      'Environmental fee',
    ]);
    const asStaff = serviceResponseSchema.parse((await get(staff, `/${service.id}`)).body);
    expect(asStaff.service.fees).toHaveLength(2);

    const cleared = await write('put', admin, `/${service.id}/fees`, { fees: [] });
    expect(serviceResponseSchema.parse(cleared.body).service.fees).toEqual([]);
    expect(await db.serviceFee.count({ where: { serviceId: service.id } })).toBe(0);
  });

  it('refuses more than ten fees, bad amounts, staff and other organizations', async () => {
    const service = await create(owner);
    const fee = fees[0]!;
    const tooMany = await write('put', owner, `/${service.id}/fees`, {
      fees: Array.from({ length: 11 }, () => fee),
    });
    expect(tooMany.status).toBe(400);
    expect(errorOf(tooMany).message).toContain('at most 10');
    expect(
      (await write('put', owner, `/${service.id}/fees`, { fees: [{ ...fee, amount: 1.5 }] }))
        .status,
    ).toBe(400);
    expect((await write('put', staff, `/${service.id}/fees`, { fees })).status).toBe(403);
    expect((await write('put', ownerB, `/${service.id}/fees`, { fees }, orgB)).status).toBe(404);
    expect(await db.serviceFee.count({ where: { serviceId: service.id } })).toBe(0);
  });

  it('keeps concurrent replacements whole: the result is one list, not a mix', async () => {
    const service = await create(owner);
    const lists = Array.from({ length: 5 }, (_, i) => ({
      fees: Array.from({ length: 3 }, (_, j) => ({
        name: `List ${i} fee ${j}`,
        amount: 100,
        collection: 'PAY_ON_DAY',
      })),
    }));
    const results = await Promise.all(
      lists.map((body) => write('put', owner, `/${service.id}/fees`, body)),
    );
    expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);
    const stored = await db.serviceFee.findMany({
      where: { serviceId: service.id },
      orderBy: { position: 'asc' },
    });
    expect(stored).toHaveLength(3);
    expect(new Set(stored.map((f) => f.name.split(' fee ')[0])).size).toBe(1);
  });

  it("cannot attach a fee to another organization's service, even in the database", async () => {
    const theirs = await create(ownerB, islandTour, orgB);
    await expect(
      db.serviceFee.create({
        data: {
          organizationId: orgA,
          serviceId: theirs.id,
          name: 'Sneaky',
          amount: 1,
          collection: 'PAY_ON_DAY',
          position: 0,
        },
      }),
    ).rejects.toThrow();
  });
});

describe('organization currency', () => {
  it('reports the currency, PHP by default', async () => {
    const a = organizationResponseSchema.parse(
      (await request(app).get(`/api/v1/organizations/${orgA}`).set('cookie', staff.cookie)).body,
    );
    expect(a.organization.currency).toBe('PHP');
    const b = organizationResponseSchema.parse(
      (await request(app).get(`/api/v1/organizations/${orgB}`).set('cookie', ownerB.cookie)).body,
    );
    expect(b.organization.currency).toBe('USD');
  });

  it('is checked by the database', async () => {
    await expect(
      db.organization.update({ where: { id: orgA }, data: { currency: 'php' } }),
    ).rejects.toThrow();
  });
});

describe('tours (ADR-0014)', () => {
  const packageTour = {
    name: 'Coron and El Nido, 3 days',
    defaultCapacity: 12,
    adultPrice: 1200000,
    tourType: 'PACKAGE',
    durationDays: 3,
    durationNights: 2,
    departurePeriods: [{ name: 'Morning', startTime: '07:30' }],
    itinerary: [
      { day: 2, title: 'Island hopping', activities: ['Snorkelling'], destinations: ['Kayangan'] },
      { day: 1, title: 'Arrival', destinations: ['Coron town'] },
    ],
    inclusions: [
      { category: 'ACCOMMODATION', description: '2 nights in a beach hotel' },
      { category: 'TRANSFER', description: 'Airport transfers' },
    ],
  };

  it('makes existing-style services day tours with joiners', async () => {
    const service = await create(admin);
    expect(service).toMatchObject({
      kind: 'TOUR',
      tourType: 'DAY',
      durationMinutes: islandTour.durationMinutes,
      durationDays: null,
      durationNights: null,
      joinerEnabled: true,
      departurePeriods: [],
      itinerary: [],
      inclusions: [],
    });
  });

  it('creates a package with its days in minutes, itinerary in day order and inclusions', async () => {
    const service = await create(admin, packageTour);
    expect(service).toMatchObject({
      tourType: 'PACKAGE',
      durationDays: 3,
      durationNights: 2,
      durationMinutes: 3 * 1440,
      departurePeriods: [{ name: 'Morning', startTime: '07:30' }],
      inclusions: packageTour.inclusions,
    });
    expect(service.itinerary).toEqual([
      { day: 1, title: 'Arrival', description: '', activities: [], destinations: ['Coron town'] },
      {
        day: 2,
        title: 'Island hopping',
        description: '',
        activities: ['Snorkelling'],
        destinations: ['Kayangan'],
      },
    ]);
  });

  it('creates a private-only tour without per-person prices', async () => {
    const service = await create(admin, {
      name: 'Private island day',
      durationMinutes: 480,
      defaultCapacity: 8,
      joinerEnabled: false,
      privatePrice: 1500000,
    });
    expect(service).toMatchObject({
      joinerEnabled: false,
      adultPrice: null,
      childPrice: null,
      infantPrice: null,
      privatePrice: 1500000,
    });
  });

  it('saves private rates by group size, and switches back to one private price', async () => {
    const tiers = [
      { upTo: 2, amount: 200000 },
      { upTo: 4, amount: 350000 },
    ];
    const service = await create(admin, {
      name: 'Private boat by group',
      durationMinutes: 480,
      defaultCapacity: 8,
      joinerEnabled: false,
      privateTiers: tiers,
    });
    expect(service).toMatchObject({ privatePrice: null, privateTiers: tiers });
    const both = await write('patch', admin, `/${service.id}`, { privatePrice: 900000 });
    expect(both.status).toBe(400);
    expect(errorOf(both).message).toBe('Use one private price or rates by group size, not both.');
    const back = await write('patch', admin, `/${service.id}`, {
      privatePrice: 900000,
      privateTiers: [],
    });
    expect(back.status).toBe(200);
    expect(serviceResponseSchema.parse(back.body).service).toMatchObject({
      privatePrice: 900000,
      privateTiers: [],
    });
    const none = await write('patch', admin, `/${service.id}`, { privatePrice: null });
    expect(errorOf(none).message).toBe('Offer joiners, a private option, or both.');
    const unordered = await write('patch', admin, `/${service.id}`, {
      privatePrice: null,
      privateTiers: [...tiers].reverse(),
    });
    expect(unordered.status).toBe(400);
  });

  it.each([
    [{ ...islandTour, tourType: 'PACKAGE' }, 'Enter the number of days.'],
    [{ ...packageTour, durationNights: 0 }, 'A 3-day package has 2 or 3 nights.'],
    [
      { ...islandTour, joinerEnabled: false, privatePrice: null },
      'Offer joiners, a private option, or both.',
    ],
    [
      { ...islandTour, joinerEnabled: false },
      'A private-only tour has no per-person prices: remove them.',
    ],
    [
      { ...islandTour, itinerary: packageTour.itinerary },
      'A day tour has no day-by-day itinerary.',
    ],
    [
      {
        ...islandTour,
        departurePeriods: [
          { name: 'AM', startTime: '08:00' },
          { name: 'Early', startTime: '08:00' },
        ],
      },
      'Two periods start at 08:00. Give each its own time.',
    ],
  ])('refuses a tour that breaks a rule (%#)', async (body, message) => {
    const res = await write('post', admin, '', body);
    expect(res.status).toBe(400);
    expect(errorOf(res).message).toBe(message);
  });

  it('checks the rules on the service with the changes applied', async () => {
    const day = await create(admin);
    // Turning off joiners keeps the per-person prices, which a private-only tour may not have.
    const half = await write('patch', admin, `/${day.id}`, { joinerEnabled: false });
    expect(half.status).toBe(400);
    expect(errorOf(half).message).toBe(
      'A private-only tour has no per-person prices: remove them.',
    );
    const privateOnly = await write('patch', admin, `/${day.id}`, {
      joinerEnabled: false,
      adultPrice: null,
      childPrice: null,
      infantPrice: null,
    });
    expect(privateOnly.status).toBe(200);

    // To a package: the days are needed, and the minutes follow them.
    const noDays = await write('patch', admin, `/${day.id}`, { tourType: 'PACKAGE' });
    expect(noDays.status).toBe(400);
    expect(errorOf(noDays).message).toBe('Enter the number of days.');
    const pkg = await write('patch', admin, `/${day.id}`, {
      tourType: 'PACKAGE',
      durationDays: 4,
      durationNights: 3,
    });
    expect(pkg.status).toBe(200);
    expect(serviceResponseSchema.parse(pkg.body).service.durationMinutes).toBe(4 * 1440);
    const longer = await write('patch', admin, `/${day.id}`, {
      durationDays: 5,
      durationNights: 4,
    });
    expect(serviceResponseSchema.parse(longer.body).service.durationMinutes).toBe(5 * 1440);

    // Back to a day tour: its own minutes are needed, and the days must go.
    const noMinutes = await write('patch', admin, `/${day.id}`, {
      tourType: 'DAY',
      durationDays: null,
      durationNights: null,
    });
    expect(noMinutes.status).toBe(400);
    expect(errorOf(noMinutes).message).toBe('Enter the duration.');
    const back = await write('patch', admin, `/${day.id}`, {
      tourType: 'DAY',
      durationMinutes: 300,
      durationDays: null,
      durationNights: null,
    });
    expect(back.status).toBe(200);
    expect(serviceResponseSchema.parse(back.body).service).toMatchObject({
      tourType: 'DAY',
      durationMinutes: 300,
      durationDays: null,
    });
  });

  it("does not change another organization's tour, and staff cannot change tours", async () => {
    const tour = await create(admin, packageTour);
    const other = await write(
      'patch',
      ownerB,
      `/${tour.id}`,
      { durationDays: 2, durationNights: 1 },
      orgB,
    );
    expect(other.status).toBe(404);
    expect(
      (await write('patch', staff, `/${tour.id}`, { durationDays: 2, durationNights: 1 })).status,
    ).toBe(403);
    const row = await db.service.findUniqueOrThrow({ where: { id: tour.id } });
    expect(row.durationDays).toBe(3);
  });

  it('is backed by database checks', async () => {
    const tour = await create(admin, packageTour);
    await expect(
      db.service.update({ where: { id: tour.id }, data: { durationMinutes: 480 } }),
    ).rejects.toThrow(/service_duration_check/);
    await expect(
      db.service.update({ where: { id: tour.id }, data: { joinerEnabled: false } }),
    ).rejects.toThrow(/service_modes_check/);
    await expect(
      db.service.update({
        where: { id: tour.id },
        data: { privatePrice: 900000, privateTiers: [{ upTo: 2, amount: 200000 }] },
      }),
    ).rejects.toThrow(/service_private_tiers_check/);
    await expect(
      db.service.update({
        where: { id: tour.id },
        data: { joinerEnabled: false, adultPrice: null, privatePrice: null, privateTiers: [] },
      }),
    ).rejects.toThrow(/service_modes_check/);
  });
});

describe('operating weekdays (ADR-0015)', () => {
  it('runs a new tour every day, and saves the days given sorted without repeats', async () => {
    const tour = await create(admin);
    expect(tour.operatingWeekdays).toEqual([1, 2, 3, 4, 5, 6, 7]);
    const res = await write('patch', admin, `/${tour.id}`, { operatingWeekdays: [6, 1, 6, 7] });
    expect(res.status).toBe(200);
    expect(serviceResponseSchema.parse(res.body).service.operatingWeekdays).toEqual([1, 6, 7]);
  });

  it('refuses a tour that runs on no day, and days that do not exist', async () => {
    const tour = await create(admin);
    const none = await write('patch', admin, `/${tour.id}`, { operatingWeekdays: [] });
    expect(none.status).toBe(400);
    expect(errorOf(none).message).toBe('Pick at least one day the tour runs.');
    expect((await write('patch', admin, `/${tour.id}`, { operatingWeekdays: [0] })).status).toBe(
      400,
    );
  });

  it('is backed by database checks', async () => {
    const tour = await create(admin);
    for (const operatingWeekdays of [[], [0], [8], [1, 2, 3, 4, 5, 6, 7, 1]]) {
      await expect(
        db.service.update({ where: { id: tour.id }, data: { operatingWeekdays } }),
      ).rejects.toThrow(/service_operating_weekdays_check/);
    }
    await expect(
      db.$executeRaw`UPDATE service SET "operatingWeekdays" = NULL WHERE id = ${tour.id}::uuid`,
    ).rejects.toThrow(/service_operating_weekdays_check/);
  });
});

const DAY_MS = 86400000;
/** A date `days` from today in Manila (org A's timezone). */
const manilaDate = (days: number) =>
  toLocal(new Date(Date.now() + days * DAY_MS), 'Asia/Manila').date;
const REFERENCE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

/** A booking on a departure of `serviceId` at 08:00 on `date` (Manila), straight in the database. */
async function bookOn(serviceId: string, date: string, status: 'CONFIRMED' | 'CANCELLED') {
  const departure = await db.departure.create({
    data: {
      organizationId: orgA,
      serviceId,
      startsAt: fromLocal(date, '08:00', 'Asia/Manila'),
      capacity: 10,
      seatsTaken: status === 'CONFIRMED' ? 1 : 0,
    },
  });
  await db.booking.create({
    data: {
      organizationId: orgA,
      departureId: departure.id,
      idempotencyKey: randomUUID(),
      reference: Array.from(
        { length: 8 },
        () => REFERENCE_ALPHABET[Math.floor(Math.random() * REFERENCE_ALPHABET.length)],
      ).join(''),
      status,
      adults: 1,
      seatsHeld: 1,
      source: 'OTHER',
      guestName: 'Guest',
      guestPhone: '09171234567',
      currency: 'PHP',
      priceLines: [],
      serviceName: 'Tour',
      listPriceAmount: 0,
      priceAmount: 0,
      includedFeesAmount: 0,
      payOnDayAmount: 0,
      totalAmount: 0,
    },
  });
}

describe('closed dates (ADR-0015)', () => {
  const closedPath = (serviceId: string, date: string) => `/${serviceId}/closed-dates/${date}`;

  it('lets the owner and admins close a date with a note, reopen it, and repeat either step', async () => {
    const tour = await create(admin);
    const date = manilaDate(10);
    const closed = await write('put', owner, closedPath(tour.id, date), { note: ' Typhoon ' });
    expect(closed.status).toBe(200);
    expect(closedDateResponseSchema.parse(closed.body).closedDate).toEqual({
      date,
      note: 'Typhoon',
    });
    const again = await write('put', admin, closedPath(tour.id, date), {});
    expect(closedDateResponseSchema.parse(again.body).closedDate).toEqual({ date, note: '' });
    expect(await db.serviceClosedDate.count({ where: { serviceId: tour.id } })).toBe(1);
    expect(logs()).toContain('"event":"service.date_closed"');

    const list = await get(
      staff,
      `/${tour.id}/closed-dates?from=${manilaDate(0)}&to=${manilaDate(30)}`,
    );
    expect(list.status).toBe(200);
    expect(closedDatesResponseSchema.parse(list.body).closedDates).toEqual([{ date, note: '' }]);

    expect((await write('delete', admin, closedPath(tour.id, date))).status).toBe(204);
    expect((await write('delete', admin, closedPath(tour.id, date))).status).toBe(204);
    expect(await db.serviceClosedDate.count({ where: { serviceId: tour.id } })).toBe(0);
  });

  it('lists dates in order within the range only', async () => {
    const tour = await create(admin);
    for (const days of [20, 5, 40]) {
      expect((await write('put', admin, closedPath(tour.id, manilaDate(days)))).status).toBe(200);
    }
    const list = await get(
      owner,
      `/${tour.id}/closed-dates?from=${manilaDate(0)}&to=${manilaDate(30)}`,
    );
    expect(closedDatesResponseSchema.parse(list.body).closedDates.map((c) => c.date)).toEqual([
      manilaDate(5),
      manilaDate(20),
    ]);
    const tooWide = await get(
      owner,
      `/${tour.id}/closed-dates?from=${manilaDate(0)}&to=${manilaDate(400)}`,
    );
    expect(tooWide.status).toBe(400);
  });

  it('refuses a date with bookings until they are cancelled', async () => {
    const tour = await create(admin);
    const date = manilaDate(12);
    await bookOn(tour.id, date, 'CONFIRMED');
    const refused = await write('put', admin, closedPath(tour.id, date));
    expect(refused.status).toBe(409);
    expect(errorOf(refused).message).toBe(DATE_HAS_BOOKINGS);
    expect(await db.serviceClosedDate.count({ where: { serviceId: tour.id } })).toBe(0);

    await db.booking.updateMany({
      where: { departure: { serviceId: tour.id } },
      data: { status: 'CANCELLED' },
    });
    await db.departure.updateMany({ where: { serviceId: tour.id }, data: { seatsTaken: 0 } });
    expect((await write('put', admin, closedPath(tour.id, date))).status).toBe(200);
  });

  it('closes a date whose only bookings are cancelled, and the dates next to a booked one', async () => {
    const tour = await create(admin);
    await bookOn(tour.id, manilaDate(14), 'CANCELLED');
    await bookOn(tour.id, manilaDate(16), 'CONFIRMED');
    expect((await write('put', admin, closedPath(tour.id, manilaDate(14)))).status).toBe(200);
    expect((await write('put', admin, closedPath(tour.id, manilaDate(15)))).status).toBe(200);
    expect((await write('put', admin, closedPath(tour.id, manilaDate(17)))).status).toBe(200);
  });

  it('refuses past dates, dates beyond two years, bad dates and bad notes', async () => {
    const tour = await create(admin);
    expect((await write('put', admin, closedPath(tour.id, manilaDate(0)))).status).toBe(200);
    const past = await write('put', admin, closedPath(tour.id, manilaDate(-1)));
    expect(past.status).toBe(400);
    expect(errorOf(past).message).toBe('Pick today or a later date.');
    expect((await write('put', admin, closedPath(tour.id, manilaDate(731)))).status).toBe(400);
    expect((await write('put', admin, closedPath(tour.id, '2027-02-30'))).status).toBe(400);
    expect((await write('delete', admin, closedPath(tour.id, 'tomorrow'))).status).toBe(400);
    const longNote = await write('put', admin, closedPath(tour.id, manilaDate(3)), {
      note: 'x'.repeat(201),
    });
    expect(longNote.status).toBe(400);
  });

  it('refuses staff (403), other organizations and outsiders (404); changes nothing', async () => {
    const tour = await create(admin);
    const date = manilaDate(8);
    expect((await write('put', staff, closedPath(tour.id, date))).status).toBe(403);
    expect((await write('put', ownerB, closedPath(tour.id, date))).status).toBe(404);
    expect((await write('put', ownerB, closedPath(tour.id, date), {}, orgB)).status).toBe(404);
    expect((await write('delete', ownerB, closedPath(tour.id, date), {}, orgB)).status).toBe(404);
    const list = await get(ownerB, `/${tour.id}/closed-dates?from=${date}&to=${date}`, orgB);
    expect(list.status).toBe(404);
    expect((await get(outsider, `/${tour.id}/closed-dates?from=${date}&to=${date}`)).status).toBe(
      404,
    );
    expect(await db.serviceClosedDate.count({ where: { serviceId: tour.id } })).toBe(0);

    await write('put', admin, closedPath(tour.id, date));
    expect((await write('delete', staff, closedPath(tour.id, date))).status).toBe(403);
    expect(await db.serviceClosedDate.count({ where: { serviceId: tour.id } })).toBe(1);
  });

  it("cannot attach a closed date to another organization's service, even in the database", async () => {
    const tour = await create(admin);
    await expect(
      db.serviceClosedDate.create({
        data: { organizationId: orgB, serviceId: tour.id, date: new Date('2027-01-05') },
      }),
    ).rejects.toThrow();
  });
});

describe('changing a booked tour (owner decision, 2026-12-12)', () => {
  const pkg = {
    name: 'Coron, 3 days',
    defaultCapacity: 12,
    adultPrice: 1200000,
    tourType: 'PACKAGE',
    durationDays: 3,
    durationNights: 2,
    departurePeriods: [{ name: 'Morning', startTime: '08:00' }],
  };

  it('refuses a new tour type or number of days while trips not yet over have bookings', async () => {
    const tour = await create(admin, pkg);
    await bookOn(tour.id, manilaDate(5), 'CONFIRMED');
    const longer = await write('patch', admin, `/${tour.id}`, {
      durationDays: 4,
      durationNights: 3,
    });
    expect(longer.status).toBe(409);
    expect(errorOf(longer).message).toBe(TOUR_SHAPE_LOCKED);
    const day = await write('patch', admin, `/${tour.id}`, {
      tourType: 'DAY',
      durationMinutes: 480,
      durationDays: null,
      durationNights: null,
    });
    expect(day.status).toBe(409);
    // Everything else still changes, the same days sent again included (the form sends them).
    const renamed = await write('patch', admin, `/${tour.id}`, {
      name: 'Coron, 3 days and 2 nights',
      tourType: 'PACKAGE',
      durationDays: 3,
      durationNights: 3,
    });
    expect(renamed.status).toBe(200);
    const row = await db.service.findUniqueOrThrow({ where: { id: tour.id } });
    expect([row.tourType, row.durationDays]).toEqual(['PACKAGE', 3]);
  });

  it('counts a package under way, but not cancelled bookings or trips that are over', async () => {
    const running = await create(admin, pkg);
    await bookOn(running.id, manilaDate(-1), 'CONFIRMED');
    expect(
      (await write('patch', admin, `/${running.id}`, { durationDays: 2, durationNights: 1 }))
        .status,
    ).toBe(409);

    const done = await create(admin, pkg);
    await bookOn(done.id, manilaDate(-5), 'CONFIRMED');
    await bookOn(done.id, manilaDate(6), 'CANCELLED');
    const res = await write('patch', admin, `/${done.id}`, { durationDays: 2, durationNights: 1 });
    expect(res.status).toBe(200);
    expect(serviceResponseSchema.parse(res.body).service.durationDays).toBe(2);
  });
});

describe('trip details on the Booking page plan (ADR-0017, amended 2026-12-15)', () => {
  it('saves what booking needs, refuses descriptions and package details, and keeps what was saved', async () => {
    const saved = await create(owner, islandTour);
    await db.organization.update({ where: { id: orgA }, data: { plan: 'BOOKING_PAGE' } });
    try {
      const { description: _description, ...bare } = islandTour;
      expect((await create(admin, { ...bare, name: 'No description' })).description).toBe('');

      const refusals = [
        await write('post', owner, '', islandTour),
        await write('patch', admin, `/${saved.id}`, { description: 'New words' }),
        await write('patch', owner, `/${saved.id}`, {
          itinerary: [
            { day: 1, title: 'Arrival', description: '', activities: [], destinations: [] },
          ],
        }),
        await write('patch', owner, `/${saved.id}`, {
          inclusions: [{ category: 'MEAL', description: 'Breakfast' }],
        }),
      ];
      for (const res of refusals) {
        expect(res.status).toBe(403);
        expect(errorOf(res).message).toBe(NEEDS_WEBSITE_PLAN_FOR_DETAILS);
      }

      // Other changes keep the saved description; emptying it is allowed.
      const renamed = await write('patch', owner, `/${saved.id}`, { name: 'Renamed' });
      expect(renamed.status).toBe(200);
      expect(serviceResponseSchema.parse(renamed.body).service.description).toBe(
        islandTour.description,
      );
      const emptied = await write('patch', owner, `/${saved.id}`, { description: '  ' });
      expect(emptied.status).toBe(200);
      expect(serviceResponseSchema.parse(emptied.body).service.description).toBe('');

      // Staff are still refused for their role first.
      expect((await write('patch', staff, `/${saved.id}`, { name: 'x' })).status).toBe(403);
    } finally {
      await db.organization.update({ where: { id: orgA }, data: { plan: 'WEBSITE' } });
    }
  });

  it('drops hidden itinerary days past a package made shorter, and keeps the rest', async () => {
    const day = (n: number) => ({ day: n, title: `Day ${n}`, activities: [], destinations: [] });
    const saved = await create(owner, {
      ...islandTour,
      tourType: 'PACKAGE',
      durationDays: 3,
      durationNights: 2,
      departurePeriods: [{ name: 'Morning', startTime: '07:30' }],
      itinerary: [day(1), day(2), day(3)],
    });
    await db.organization.update({ where: { id: orgA }, data: { plan: 'BOOKING_PAGE' } });
    try {
      const shorter = await write('patch', owner, `/${saved.id}`, {
        durationDays: 2,
        durationNights: 1,
      });
      expect(shorter.status).toBe(200);
      const { service } = serviceResponseSchema.parse(shorter.body);
      expect(service.durationDays).toBe(2);
      expect(service.itinerary.map((d) => d.day)).toEqual([1, 2]);
    } finally {
      await db.organization.update({ where: { id: orgA }, data: { plan: 'WEBSITE' } });
    }
  });
});
