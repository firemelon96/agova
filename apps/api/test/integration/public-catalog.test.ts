import { randomUUID } from 'node:crypto';
import { createCredentialUser } from '@agova/auth';
import {
  errorResponseSchema,
  publicCatalogResponseSchema,
  publicDeparturesResponseSchema,
  EMPTY_ORGANIZATION_PROFILE,
  ORGANIZATION_PROFILE_FIELDS,
} from '@agova/validation';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createOrganization } from '../../src/organizations/service';
import { fromLocal, toLocal, weekdayOf } from '../../src/departures/local-time';
import { createMemoryImageStorage, newImageKey } from '../../src/media/storage';
import { PUBLIC_READS_PER_MINUTE } from '../../src/public/routes';
import { buildTestApp, MEDIA_ORIGIN, nextClientIp } from '../helpers';
import { integrationDb } from './db';

// The public booking page's reads (ADR-0004 slice 2) against real PostgreSQL. Two organizations
// with public addresses, and one without, to check that each page shows only its own catalog.
const db = integrationDb();
const { app, auth } = buildTestApp({ db });
const tag = randomUUID();
const short = tag.slice(0, 8);
const userEmails: string[] = [];
const orgIds: string[] = [];
const DAY = 86400000;

/** The keys of `body[list][0]` (or `body[list]` for an object), sorted, as the API sent them. */
function keysOf(body: unknown, field: string): string[] {
  const value = (body as Record<string, unknown>)[field];
  const item: unknown = Array.isArray(value) ? value[0] : value;
  return Object.keys(item as object).sort();
}

let orgA: string;
let orgB: string;
let orgHidden: string;
const slugA = `pa-${short}`;
const slugB = `pb-${short}`;

async function service(org: string, extra: object = {}): Promise<string> {
  const row = await db.service.create({
    data: {
      organizationId: org,
      name: `Tour ${randomUUID().slice(0, 8)}`,
      status: 'PUBLISHED',
      durationMinutes: 480,
      defaultCapacity: 10,
      adultPrice: 140000,
      childPrice: 100000,
      infantPrice: 0,
      privatePrice: 900000,
      ...extra,
    },
  });
  return row.id;
}

async function departure(
  serviceId: string,
  extra: {
    org?: string;
    startsAt?: Date;
    seatsTaken?: number;
    status?: 'SCHEDULED' | 'CANCELLED';
    isPrivate?: boolean;
  } = {},
): Promise<string> {
  const { org = orgA, startsAt = new Date(Date.now() + 7 * DAY), ...rest } = extra;
  const row = await db.departure.create({
    data: { organizationId: org, serviceId, startsAt, capacity: 10, ...rest },
  });
  return row.id;
}

function catalog(slug: string) {
  return request(app).get(`/api/v1/public/organizations/${slug}`);
}

function departures(slug: string, query: Record<string, string>) {
  return request(app).get(`/api/v1/public/organizations/${slug}/departures`).query(query);
}

/**
 * Local dates in Asia/Manila (org A's timezone) from yesterday to `days` days ahead. Starting
 * yesterday keeps departures that already started inside the range, so their exclusion is tested
 * at any time of day.
 */
function nextDays(days: number): { from: string; to: string } {
  return {
    from: toLocal(new Date(Date.now() - DAY), 'Asia/Manila').date,
    to: toLocal(new Date(Date.now() + (days - 1) * DAY), 'Asia/Manila').date,
  };
}

beforeAll(async () => {
  const email = `public-owner-${tag}@example.test`;
  userEmails.push(email);
  const { id: ownerId } = await createCredentialUser(auth, {
    email,
    password: `Pw-${randomUUID()}`,
    name: 'Owner',
    emailVerified: true,
  });
  orgA = (
    await createOrganization(db, {
      name: `A ${tag}`,
      timezone: 'Asia/Manila',
      slug: slugA,
      ownerUserId: ownerId,
    })
  ).id;
  orgB = (
    await createOrganization(db, {
      name: `B ${tag}`,
      timezone: 'UTC',
      currency: 'USD',
      slug: slugB,
      ownerUserId: ownerId,
    })
  ).id;
  orgHidden = (
    await createOrganization(db, { name: `Hidden ${tag}`, timezone: 'UTC', ownerUserId: ownerId })
  ).id;
  orgIds.push(orgA, orgB, orgHidden);
  // Trip descriptions, photos and package details need the Website plan (ADR-0017, amended
  // 2026-12-15); these tests are about everything else, and the plan has its own tests.
  await db.organization.updateMany({
    where: { id: { in: [orgA, orgB, orgHidden] } },
    data: { plan: 'WEBSITE' },
  });
});

afterAll(async () => {
  await db.organization.deleteMany({ where: { id: { in: orgIds } } });
  await db.user.deleteMany({ where: { email: { in: userEmails } } });
  await db.$disconnect();
});

describe('GET /api/v1/public/organizations/:slug', () => {
  it('is 404 for an unknown, malformed or reserved address, or an organization id', async () => {
    for (const slug of [`zz-${short}`, slugA.toUpperCase(), 'ab', 'admin', orgHidden, orgA]) {
      const res = await catalog(slug);
      expect(res.status, slug).toBe(404);
      expect(errorResponseSchema.parse(res.body).error.message).toBe('Booking page not found');
    }
  });

  it('shows the business and only its published services, by name, without staff fields', async () => {
    await db.service.createMany({
      data: [
        {
          organizationId: orgA,
          name: 'B published',
          status: 'PUBLISHED',
          durationMinutes: 60,
          defaultCapacity: 5,
          adultPrice: 1000,
        },
        {
          organizationId: orgA,
          name: 'C on request',
          status: 'PUBLISHED',
          confirmationMode: 'ON_REQUEST',
          durationMinutes: 60,
          defaultCapacity: 5,
          adultPrice: 2000,
        },
        {
          organizationId: orgA,
          name: 'E deposit',
          status: 'PUBLISHED',
          depositPercent: 30,
          durationMinutes: 60,
          defaultCapacity: 5,
          adultPrice: 3000,
        },
        {
          organizationId: orgA,
          name: 'A draft',
          status: 'DRAFT',
          durationMinutes: 60,
          defaultCapacity: 5,
          adultPrice: 1000,
        },
        {
          organizationId: orgA,
          name: 'D archived',
          status: 'ARCHIVED',
          durationMinutes: 60,
          defaultCapacity: 5,
          adultPrice: 1000,
        },
        {
          organizationId: orgB,
          name: 'B own service',
          status: 'PUBLISHED',
          durationMinutes: 60,
          defaultCapacity: 5,
          adultPrice: 1000,
        },
      ],
    });
    const withFees = await service(orgA, {
      name: 'A with fees',
      fees: {
        create: [
          { name: 'Second', amount: 5000, collection: 'INCLUDED', position: 1 },
          { name: 'First', amount: 20000, collection: 'PAY_ON_DAY', position: 0 },
        ],
      },
    });

    const res = await catalog(slugA);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const body = publicCatalogResponseSchema.strict().parse(res.body);
    expect(body.organization).toEqual({
      slug: slugA,
      name: `A ${tag}`,
      timezone: 'Asia/Manila',
      currency: 'PHP',
      // Public page settings, none saved yet (owner decision, 2026-12-08).
      profile: EMPTY_ORGANIZATION_PROFILE,
    });
    // Guests book online only instant services without a deposit (ADR-0005 rule 9, until
    // checkout opens).
    expect(
      body.services.map((s) => [s.name, s.confirmationMode, s.depositPercent, s.bookableOnline]),
    ).toEqual([
      ['A with fees', 'INSTANT', null, true],
      ['B published', 'INSTANT', null, true],
      // A request the business approves (ADR-0004 decision 3).
      ['C on request', 'ON_REQUEST', null, true],
      ['E deposit', 'INSTANT', 30, false],
    ]);
    expect(body.services[0]).toEqual({
      id: withFees,
      name: 'A with fees',
      description: '',
      confirmationMode: 'INSTANT',
      durationMinutes: 480,
      kind: 'TOUR',
      routeFrom: null,
      routeTo: null,
      tourType: 'DAY',
      durationDays: null,
      durationNights: null,
      itinerary: [],
      inclusions: [],
      joinerEnabled: true,
      operatingWeekdays: [1, 2, 3, 4, 5, 6, 7],
      closedDates: [],
      adultPrice: 140000,
      childPrice: 100000,
      infantPrice: 0,
      privatePrice: 900000,
      privateTiers: [],
      depositPercent: null,
      bookableOnline: true,
      fees: [
        { name: 'First', amount: 20000, collection: 'PAY_ON_DAY' },
        { name: 'Second', amount: 5000, collection: 'INCLUDED' },
      ],
      photos: [],
    });
    // Exactly the public shape: no status, capacity, timestamps or organization id.
    expect(keysOf(res.body, 'services')).toEqual(Object.keys(body.services[0]!).sort());
    expect(keysOf(res.body, 'organization')).toEqual([
      'currency',
      'name',
      'profile',
      'slug',
      'timezone',
    ]);
    // The profile's public fields only: no organization id or timestamps.
    expect(
      Object.keys((res.body as { organization: { profile: object } }).organization.profile).sort(),
    ).toEqual([...ORGANIZATION_PROFILE_FIELDS].sort());

    const other = publicCatalogResponseSchema.parse((await catalog(slugB)).body);
    expect(other.organization.currency).toBe('USD');
    expect(other.services.map((s) => s.name)).toEqual(['B own service']);
  });

  it('stops answering when the address is removed', async () => {
    const id = (
      await createOrganization(db, {
        name: `Gone ${tag}`,
        timezone: 'UTC',
        slug: `pg-${short}`,
        ownerUserId: (await db.membership.findFirstOrThrow({ where: { organizationId: orgA } }))
          .userId,
      })
    ).id;
    orgIds.push(id);
    await db.organization.updateMany({ where: { id: { in: [id] } }, data: { plan: 'WEBSITE' } });

    expect((await catalog(`pg-${short}`)).status).toBe(200);
    await db.organization.update({ where: { id }, data: { slug: null } });
    expect((await catalog(`pg-${short}`)).status).toBe(404);
  });
});

describe('package tours on the public page (ADR-0014 decision 7)', () => {
  it('shows a package’s days, nights, itinerary and what it includes', async () => {
    const itinerary = [
      {
        day: 1,
        title: 'Arrival in El Nido',
        description: 'Check in and sunset.',
        activities: ['Sunset viewing'],
        destinations: ['Las Cabanas'],
      },
      { day: 2, title: 'Tour A', description: '', activities: [], destinations: ['Big Lagoon'] },
    ];
    const inclusions = [
      { category: 'ACCOMMODATION', description: '2 nights, beachfront room' },
      { category: 'MEAL', description: 'Daily breakfast' },
    ];
    const id = await service(orgA, {
      name: `Package ${short}`,
      tourType: 'PACKAGE',
      durationDays: 3,
      durationNights: 2,
      durationMinutes: 3 * 1440,
      itinerary,
      inclusions,
    });
    const body = publicCatalogResponseSchema.parse((await catalog(slugA)).body);
    expect(body.services.find((s) => s.id === id)).toMatchObject({
      tourType: 'PACKAGE',
      durationDays: 3,
      durationNights: 2,
      itinerary,
      inclusions,
    });
  });
});

describe('trips on the Booking page plan (ADR-0017, amended 2026-12-15)', () => {
  it('shows only what booking needs, keeps the rest, and shows it again on the Website plan', async () => {
    const withPhotos = buildTestApp({ db, imageStorage: createMemoryImageStorage(MEDIA_ORIGIN) });
    const slug = `pw-${short}`;
    const org = (
      await createOrganization(db, {
        name: `Widget ${tag}`,
        timezone: 'Asia/Manila',
        slug,
        ownerUserId: (await db.membership.findFirstOrThrow({ where: { organizationId: orgA } }))
          .userId,
      })
    ).id;
    orgIds.push(org);
    const itinerary = [
      { day: 1, title: 'Arrival', description: '', activities: [], destinations: ['El Nido'] },
    ];
    const inclusions = [{ category: 'MEAL', description: 'Daily breakfast' }];
    const id = await service(org, {
      description: 'Big Lagoon and lunch on the beach.',
      tourType: 'PACKAGE',
      durationDays: 2,
      durationNights: 1,
      durationMinutes: 2 * 1440,
      itinerary,
      inclusions,
    });
    const image = await db.image.create({
      data: {
        organizationId: org,
        key: newImageKey(),
        width: 1600,
        height: 1067,
        bytes: 1000,
      },
    });
    await db.servicePhoto.create({
      data: { organizationId: org, serviceId: id, imageId: image.id, position: 0 },
    });
    const trip = async () => {
      const res = await request(withPhotos.app)
        .get(`/api/v1/public/organizations/${slug}`)
        .set('x-forwarded-for', nextClientIp());
      expect(res.status).toBe(200);
      return publicCatalogResponseSchema.parse(res.body).services.find((s) => s.id === id);
    };

    // A new business is on "Booking page and widget".
    expect(await trip()).toMatchObject({
      description: '',
      photos: [],
      itinerary: [],
      inclusions: [],
      tourType: 'PACKAGE',
      durationDays: 2,
      adultPrice: 140000,
    });
    expect(await db.service.findUniqueOrThrow({ where: { id } })).toMatchObject({
      description: 'Big Lagoon and lunch on the beach.',
      itinerary,
      inclusions,
    });

    await db.organization.update({ where: { id: org }, data: { plan: 'WEBSITE' } });
    const full = await trip();
    expect(full).toMatchObject({
      description: 'Big Lagoon and lunch on the beach.',
      itinerary,
      inclusions,
    });
    expect(full?.photos.map((p) => p.id)).toEqual([image.id]);
  });
});

describe('GET /api/v1/public/organizations/:slug/departures', () => {
  it('lists only upcoming, open departures of published services, full ones included', async () => {
    const tour = await service(orgA, { name: `Open ${short}` });
    const noPrivate = await service(orgA, { privatePrice: null });
    const draft = await service(orgA, { status: 'DRAFT' });
    const archived = await service(orgA, { status: 'ARCHIVED' });
    const onRequest = await service(orgA, { confirmationMode: 'ON_REQUEST' });
    const other = await service(orgB);
    const at = (hours: number) => new Date(Date.now() + 2 * DAY + hours * 3600000);

    const open = await departure(tour, { startsAt: at(0) });
    const partial = await departure(tour, { startsAt: at(1), seatsTaken: 4 });
    const full = await departure(tour, { startsAt: at(2), seatsTaken: 10 });
    const plain = await departure(noPrivate, { startsAt: at(3) });
    const requested = await departure(onRequest, { startsAt: at(4) });
    // Not shown:
    await departure(tour, { startsAt: new Date(Date.now() - 3600000) });
    await departure(tour, { startsAt: at(5), status: 'CANCELLED' });
    await departure(tour, { startsAt: at(6), isPrivate: true, seatsTaken: 10 });
    await departure(draft, { startsAt: at(7) });
    await departure(archived, { startsAt: at(8) });
    await departure(other, { org: orgB, startsAt: at(9) });

    const res = await departures(slugA, nextDays(7));
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const body = publicDeparturesResponseSchema.parse(res.body);
    expect(body.truncated).toBe(false);
    // No deposit on these services: every seat left can be booked online, except on the
    // on-request one, whose unpaid requests take at most half (ADR-0004 decision 3).
    expect(
      body.departures.map((d) => d.onlineSeatsLeft === d.seatsLeft || d.id === requested),
    ).not.toContain(false);
    expect(body.departures.find((d) => d.id === requested)?.onlineSeatsLeft).toBe(5);
    expect(body.departures.map((d) => [d.id, d.seatsLeft, d.privateAvailable])).toEqual([
      [open, 10, true],
      [partial, 6, false],
      [full, 0, false],
      [plain, 10, false],
      [requested, 10, true],
    ]);
    const first = body.departures[0]!;
    const local = toLocal(new Date(first.startsAt), 'Asia/Manila');
    expect([first.localDate, first.localTime]).toEqual([local.date, local.time]);
    expect(keysOf(res.body, 'departures')).toEqual(
      [
        'capacity',
        'closed',
        'id',
        'localDate',
        'localTime',
        'onlineSeatsLeft',
        'periodName',
        'privateAvailable',
        'privateOnline',
        'seatsLeft',
        'serviceId',
        'startsAt',
      ].sort(),
    );

    const one = publicDeparturesResponseSchema.parse(
      (await departures(slugA, { ...nextDays(7), serviceId: noPrivate })).body,
    );
    expect(one.departures.map((d) => d.id)).toEqual([plain]);
  });

  it("never shows another organization's departures, even asked for its service", async () => {
    const other = await service(orgB);
    await departure(other, { org: orgB });
    const res = await departures(slugA, { ...nextDays(14), serviceId: other });
    expect(res.status).toBe(200);
    expect(publicDeparturesResponseSchema.parse(res.body).departures).toEqual([]);
  });

  it.each([
    [{ from: '2026-12-10' }, ''],
    [{ from: '2026-12-10', to: '2026-12-09' }, 'End on or after the start date.'],
    [{ from: '2026-12-01', to: '2027-01-01' }, 'Use at most 31 days.'],
    [{ from: '2026-02-30', to: '2026-03-01' }, 'This date does not exist.'],
    [{ from: '2026-12-01', to: '2026-12-02', serviceId: 'nope' }, ''],
  ])('refuses the query %j', async (query, message) => {
    const res = await departures(slugA, query);
    expect(res.status).toBe(400);
    if (message) expect(errorResponseSchema.parse(res.body).error.message).toBe(message);
  });

  it('is 404 for an unknown address', async () => {
    expect((await departures(`zz-${short}`, nextDays(1))).status).toBe(404);
  });
});

describe('open dates on the public page (ADR-0015)', () => {
  const morning = [{ name: 'Morning', startTime: '08:00' }];
  /** The Manila date `days` from today. */
  const day = (days: number) => toLocal(new Date(Date.now() + days * DAY), 'Asia/Manila').date;
  const at8 = (date: string) => fromLocal(date, '08:00', 'Asia/Manila');
  const list = async (serviceId: string, from = day(5), to = day(7), slug = slugA) => {
    const res = await departures(slug, { from, to, serviceId });
    expect(res.status).toBe(200);
    return publicDeparturesResponseSchema.parse(res.body).departures;
  };

  it('offers every date at each start time, with the default seats and no departure row', async () => {
    const serviceId = await service(orgA, { departurePeriods: morning, defaultCapacity: 12 });
    const listed = await list(serviceId);
    expect(listed).toEqual(
      [day(5), day(6), day(7)].map((date) => ({
        id: null,
        serviceId,
        startsAt: at8(date).toISOString(),
        localDate: date,
        localTime: '08:00',
        periodName: 'Morning',
        seatsLeft: 12,
        capacity: null,
        onlineSeatsLeft: 12,
        privateAvailable: true,
        privateOnline: false,
        closed: false,
      })),
    );
    expect(await db.departure.count({ where: { serviceId } })).toBe(0);
  });

  it('shows the departure where there is one; a private one is not offered, a cancelled one is open again', async () => {
    const serviceId = await service(orgA, { departurePeriods: morning });
    const booked = await departure(serviceId, { startsAt: at8(day(5)), seatsTaken: 3 });
    await departure(serviceId, { startsAt: at8(day(6)), status: 'CANCELLED' });
    await departure(serviceId, { startsAt: at8(day(7)), seatsTaken: 10, isPrivate: true });
    const listed = await list(serviceId);
    expect(listed.map((d) => [d.localDate, d.id, d.seatsLeft])).toEqual([
      [day(5), booked, 7],
      [day(6), null, 10],
    ]);
  });

  it('hides closed dates and weekdays the tour does not run, departures there included', async () => {
    const offDay = weekdayOf(day(6));
    const serviceId = await service(orgA, {
      departurePeriods: morning,
      operatingWeekdays: [1, 2, 3, 4, 5, 6, 7].filter((d) => d !== offDay),
    });
    await db.serviceClosedDate.create({
      data: { organizationId: orgA, serviceId, date: new Date(`${day(7)}T00:00:00Z`) },
    });
    await departure(serviceId, { startsAt: at8(day(7)), seatsTaken: 2 });
    await departure(serviceId, { startsAt: at8(day(6)), seatsTaken: 2 });
    expect((await list(serviceId)).map((d) => d.localDate)).toEqual([day(5)]);
  });

  it('lists each tour’s upcoming closed dates in the catalog, earliest first, without notes', async () => {
    const serviceId = await service(orgA, { departurePeriods: morning });
    const other = await service(orgA, { departurePeriods: morning });
    const close = (id: string, date: string) =>
      db.serviceClosedDate.create({
        data: {
          organizationId: orgA,
          serviceId: id,
          date: new Date(`${date}T00:00:00Z`),
          note: 'Staff only',
        },
      });
    await close(serviceId, day(9));
    await close(serviceId, day(3));
    await close(serviceId, day(-2)); // past: not listed
    await close(other, day(4));
    const res = await catalog(slugA).set('x-forwarded-for', nextClientIp());
    expect(res.status).toBe(200);
    const body = publicCatalogResponseSchema.parse(res.body);
    expect(body.services.find((s) => s.id === serviceId)?.closedDates).toEqual([day(3), day(9)]);
    expect(body.services.find((s) => s.id === other)?.closedDates).toEqual([day(4)]);
    expect(JSON.stringify(res.body)).not.toContain('Staff only');
  });

  it('offers nothing for drafts, tours without start times, or another organization', async () => {
    const draft = await service(orgA, { departurePeriods: morning, status: 'DRAFT' });
    const noPeriods = await service(orgA);
    const otherOrg = await service(orgB, { departurePeriods: morning });
    expect(await list(draft)).toEqual([]);
    expect(await list(noPeriods)).toEqual([]);
    expect(await list(otherOrg)).toEqual([]);
  });

  it('closes open dates during a private package, and offers no private trip next to bookings', async () => {
    const pkg = {
      departurePeriods: morning,
      tourType: 'PACKAGE' as const,
      durationDays: 3,
      durationNights: 2,
      durationMinutes: 3 * 1440,
    };
    const privateTrip = await service(orgA, pkg);
    await departure(privateTrip, { startsAt: at8(day(5)), seatsTaken: 10, isPrivate: true });
    const held = await list(privateTrip, day(5), day(9));
    expect(held.map((d) => [d.localDate, d.seatsLeft, d.privateAvailable])).toEqual([
      [day(6), 0, false],
      [day(7), 0, false],
      [day(8), 10, true],
      [day(9), 10, true],
    ]);

    const joiners = await service(orgA, pkg);
    await departure(joiners, { startsAt: at8(day(5)), seatsTaken: 2 });
    const busy = await list(joiners, day(5), day(8));
    expect(busy.map((d) => [d.localDate, d.seatsLeft, d.privateAvailable])).toEqual([
      [day(5), 8, false],
      [day(6), 10, false],
      [day(7), 10, false],
      [day(8), 10, true],
    ]);
  });
});

// Each test sends 120 requests in a row: slower than 5 s when the whole suite runs.
describe('rate limits', { timeout: 20_000 }, () => {
  it(`allows ${PUBLIC_READS_PER_MINUTE} reads a minute per client IP, then 429 with Retry-After`, async () => {
    const ip = nextClientIp();
    for (let i = 0; i < PUBLIC_READS_PER_MINUTE; i++) {
      const res = await catalog(slugA).set('x-forwarded-for', ip);
      expect(res.status).toBe(200);
    }
    const limited = await catalog(slugA).set('x-forwarded-for', ip);
    expect(limited.status).toBe(429);
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
    expect(errorResponseSchema.parse(limited.body).error.code).toBe('RATE_LIMITED');
    // Unknown addresses and departures count too: the limit is per client, not per page.
    expect((await departures(slugA, nextDays(1)).set('x-forwarded-for', ip)).status).toBe(429);
    expect((await catalog(`zz-${short}`).set('x-forwarded-for', ip)).status).toBe(429);

    expect((await catalog(slugA).set('x-forwarded-for', nextClientIp())).status).toBe(200);
  });

  it('counts requests without X-Forwarded-For too, in one shared bucket', async () => {
    // A separate app, so this shared bucket does not throttle the other tests' plain requests.
    const fresh = buildTestApp({ db }).app;
    for (let i = 0; i < PUBLIC_READS_PER_MINUTE; i++) {
      await request(fresh).get(`/api/v1/public/organizations/${slugA}`);
    }
    expect((await request(fresh).get(`/api/v1/public/organizations/${slugA}`)).status).toBe(429);
    // Same bucket as an invalid or chained header.
    expect(
      (
        await request(fresh)
          .get(`/api/v1/public/organizations/${slugA}`)
          .set('x-forwarded-for', 'not-an-ip')
      ).status,
    ).toBe(429);
  });

  // 121 sequential reads: slow when the whole suite shares the database.
  it(
    'puts forged chains and invalid values in one shared bucket',
    { timeout: 20_000 },
    async () => {
      const fresh = buildTestApp({ db }).app;
      const get = () => request(fresh).get(`/api/v1/public/organizations/${slugA}`);
      for (let i = 0; i < PUBLIC_READS_PER_MINUTE; i++) {
        // A different forged chain each time still counts against the same bucket.
        await get().set('x-forwarded-for', `198.51.100.${i % 250}, 203.0.113.1`);
      }
      expect((await get().set('x-forwarded-for', 'not-an-ip')).status).toBe(429);
    },
  );
});
