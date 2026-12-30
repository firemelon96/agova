import { randomInt, randomUUID } from 'node:crypto';
import { createCredentialUser } from '@agova/auth';
import {
  EMPTY_LISTING_DETAILS,
  errorResponseSchema,
  publicCatalogResponseSchema,
  SEASONS_PER_SERVICE_MAX,
  serviceResponseSchema,
  servicesResponseSchema,
  SERVICES_PER_ORGANIZATION_MAX,
} from '@agova/validation';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  NOT_ACCOMMODATION,
  roomsHeldMessage,
  SEASON_NOT_FOUND,
  seasonClashMessage,
  TOO_MANY_SEASONS,
} from '../../src/catalog/accommodation';
import { ACCOMMODATION_OWN_FORM, NEEDS_WEBSITE_PLAN_FOR_DETAILS } from '../../src/catalog/services';
import { createOrganization } from '../../src/organizations/service';
import { buildTestApp, nextClientIp, WEB_ORIGIN } from '../helpers';
import { integrationDb } from './db';

// Accommodation's settings and season prices (ADR-0022) against real PostgreSQL: owners and admins
// make and change a room type with its own endpoints; its hidden units follow "rooms like this".
//   Org A (Asia/Manila, Website plan): owner, staff.   Org B: ownerB.

const db = integrationDb();
const { app, auth } = buildTestApp({ db });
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

let owner: Person, staff: Person, ownerB: Person;
let orgA: string, orgB: string;
const slugA = `st-${short}`;

beforeAll(async () => {
  [owner, staff, ownerB] = (await Promise.all(['owner', 'staff', 'ownerb'].map(person))) as [
    Person,
    Person,
    Person,
  ];
  orgA = (
    await createOrganization(db, {
      name: `Stays ${tag}`,
      timezone: 'Asia/Manila',
      currency: 'PHP',
      slug: slugA,
      ownerUserId: owner.id,
    })
  ).id;
  orgB = (
    await createOrganization(db, {
      name: `B ${tag}`,
      timezone: 'Asia/Manila',
      ownerUserId: ownerB.id,
    })
  ).id;
  orgIds.push(orgA, orgB);
  await db.organization.update({
    where: { id: orgA },
    data: { plan: 'WEBSITE', serviceLimit: SERVICES_PER_ORGANIZATION_MAX },
  });
  await db.membership.create({ data: { organizationId: orgA, userId: staff.id, role: 'STAFF' } });
});

afterAll(async () => {
  await db.booking.deleteMany({ where: { organizationId: { in: orgIds } } });
  await db.organization.deleteMany({ where: { id: { in: orgIds } } });
  await db.user.deleteMany({ where: { email: { in: userEmails } } });
  await db.$disconnect();
});

const api = (org: string, path: string) => `/api/v1/organizations/${org}${path}`;

function send(
  method: 'post' | 'patch' | 'put' | 'delete',
  who: Person,
  org: string,
  path: string,
  body: object = {},
) {
  return request(app)
    [method](api(org, path))
    .set('origin', WEB_ORIGIN)
    .set('cookie', who.cookie)
    .send(body);
}

function errorOf(res: request.Response) {
  return errorResponseSchema.parse(res.body).error;
}

/** The Garden room of the boards. */
const gardenBody = (extra: object = {}) => ({
  name: `Garden room ${randomUUID().slice(0, 8)}`,
  roomCount: 2,
  guestsPerRoom: 3,
  adultsIncluded: 2,
  extraAdultFee: 50000,
  nightlyPrice: 300000,
  minNights: 1,
  checkInMinute: 14 * 60,
  checkOutMinute: 11 * 60,
  place: 'Corong-Corong, El Nido',
  depositPercent: 50,
  refundDays: 14,
  ...extra,
});

const christmas = {
  name: 'Christmas and New Year',
  firstNight: '2026-12-20',
  lastNight: '2027-01-03',
  nightlyPrice: 450000,
};
const peak = {
  name: 'Peak season',
  firstNight: '2027-01-04',
  lastNight: '2027-05-31',
  nightlyPrice: 350000,
};
const holyWeek = {
  name: 'Holy Week',
  firstNight: '2027-03-21',
  lastNight: '2027-03-28',
  nightlyPrice: 400000,
};

const serviceOf = (res: request.Response, status = 200) => {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  return serviceResponseSchema.parse(res.body).service;
};

async function room(extra: object = {}) {
  return serviceOf(
    await send('post', owner, orgA, '/services/accommodation', gardenBody(extra)),
    201,
  );
}

async function activeUnits(serviceId: string): Promise<number[]> {
  const units = await db.rentalUnit.findMany({
    where: { serviceId, removedAt: null },
    select: { number: true },
    orderBy: { number: 'asc' },
  });
  return units.map((u) => u.number);
}

const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

/** A confirmed stay of two nights, ten days ahead, in one of the listing's rooms. */
async function holdRoom(serviceId: string, unitId: string): Promise<void> {
  const midnight = Math.floor(Date.now() / 86400000) * 86400000 + 10 * 86400000 - 8 * 3600000;
  const [startsAt, endsAt] = [new Date(midnight), new Date(midnight + 2 * 86400000)];
  await db.$transaction(async (tx) => {
    const booking = await tx.booking.create({
      data: {
        organizationId: orgA,
        idempotencyKey: randomUUID(),
        reference: Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join(''),
        status: 'CONFIRMED',
        adults: 1,
        seatsHeld: 1,
        source: 'WALK_IN',
        guestName: 'Liza Cruz',
        guestPhone: '+639170000000',
        currency: 'PHP',
        priceLines: [],
        serviceName: 'Garden room',
        listPriceAmount: 600000,
        priceAmount: 600000,
        includedFeesAmount: 0,
        payOnDayAmount: 0,
        totalAmount: 600000,
        rentalServiceId: serviceId,
        rentalStartsAt: startsAt,
        rentalEndsAt: endsAt,
        rentalUnitCount: 1,
        rentalPeriodUnit: 'NIGHT',
        checkInMinute: 840,
        checkOutMinute: 660,
      },
      select: { id: true },
    });
    await tx.$executeRaw`
      INSERT INTO rental_hold
        (id, "organizationId", "serviceId", "unitServiceId", "bookingId", "unitId", period)
      VALUES (${randomUUID()}::uuid, ${orgA}::uuid, ${serviceId}::uuid, ${serviceId}::uuid,
        ${booking.id}::uuid, ${unitId}::uuid,
        tstzrange(${startsAt}::timestamptz, ${endsAt}::timestamptz, '[)'))`;
  });
}

describe('making accommodation', () => {
  it('makes a draft with its settings, one unit per room and nothing said about it yet', async () => {
    const service = await room({ description: 'Queen bed, garden view.' });
    expect(service).toMatchObject({
      kind: 'ACCOMMODATION',
      status: 'DRAFT',
      depositPercent: 50,
      rental: null,
      accommodation: {
        roomCount: 2,
        guestsPerRoom: 3,
        adultsIncluded: 2,
        extraAdultFee: 50000,
        nightlyPrice: 300000,
        checkInMinute: 840,
        checkOutMinute: 660,
        place: 'Corong-Corong, El Nido',
        refundDays: 14,
        details: EMPTY_LISTING_DETAILS,
        seasons: [],
      },
    });
    expect(await activeUnits(service.id)).toEqual([1, 2]);
    const list = await request(app).get(api(orgA, '/services')).set('cookie', staff.cookie);
    const { services } = servicesResponseSchema.parse(list.body);
    expect(services.find((s) => s.id === service.id)?.accommodation?.roomCount).toBe(2);
  });

  it('refuses settings that do not fit together', async () => {
    const cases: [object, string][] = [
      [{ adultsIncluded: 4 }, 'Use at least the adults included.'],
      [{ checkOutMinute: 15 * 60 }, 'Check out no later than check-in.'],
      [{ refundDays: null }, 'Enter how many days before check-in.'],
      [{ checkInMinute: 14 * 60 + 15 }, 'Use the hour or the half hour.'],
      [{ minNights: 31 }, 'Use at most 30 nights.'],
      [{ roomCount: 201 }, 'Use at most 200.'],
      [{ place: '' }, 'Enter the address.'],
    ];
    for (const [change, message] of cases) {
      const res = await send('post', owner, orgA, '/services/accommodation', gardenBody(change));
      expect(res.status, JSON.stringify(change)).toBe(400);
      expect(JSON.stringify(res.body)).toContain(message);
    }
  });

  it('is for owners and admins of the organization only', async () => {
    const path = '/services/accommodation';
    expect((await send('post', staff, orgA, path, gardenBody())).status).toBe(403);
    expect((await send('post', ownerB, orgA, path, gardenBody())).status).toBe(404);
  });

  it('keeps descriptions to the Website plan and counts toward the service limit', async () => {
    const path = '/services/accommodation';
    const words = await send('post', ownerB, orgB, path, gardenBody({ description: 'Words' }));
    expect(words.status).toBe(403);
    expect(errorOf(words).message).toBe(NEEDS_WEBSITE_PLAN_FOR_DETAILS);
    await db.organization.update({ where: { id: orgB }, data: { serviceLimit: 1 } });
    expect((await send('post', ownerB, orgB, path, gardenBody())).status).toBe(201);
    expect((await send('post', ownerB, orgB, path, gardenBody())).status).toBe(409);
  });
});

describe('changing accommodation', () => {
  it('changes only the settings given, checking them with the rest', async () => {
    const { id } = await room();
    const path = `/services/${id}/accommodation`;
    const details = {
      ...EMPTY_LISTING_DETAILS,
      placeType: 'COTTAGE',
      bedrooms: [{ beds: [{ type: 'QUEEN', count: 1 }], ownBathroom: true }],
      amenities: ['WIFI', 'POOL'],
    };
    const changed = serviceOf(
      await send('patch', owner, orgA, path, { nightlyPrice: 320000, details }),
    );
    expect(changed.accommodation).toMatchObject({
      nightlyPrice: 320000,
      guestsPerRoom: 3,
      details,
    });

    const tooFew = await send('patch', owner, orgA, path, { guestsPerRoom: 1 });
    expect(tooFew.status).toBe(400);
    expect(errorOf(tooFew).message).toBe('Use at least the adults included.');
    const noTerms = await send('patch', owner, orgA, path, { refundDays: null });
    expect(noTerms.status).toBe(400);
    // Dropping the deposit and its terms together is fine.
    const without = serviceOf(
      await send('patch', owner, orgA, path, { depositPercent: null, refundDays: null }),
    );
    expect(without.depositPercent).toBeNull();
  });

  it('adds and removes rooms, never one booked for a stay to come', async () => {
    const { id } = await room({ roomCount: 3 });
    const path = `/services/${id}/accommodation`;
    const units = await db.rentalUnit.findMany({
      where: { serviceId: id },
      orderBy: { number: 'asc' },
    });
    await holdRoom(id, units[1]!.id);
    await holdRoom(id, units[2]!.id);
    const down = await send('patch', owner, orgA, path, { roomCount: 1 });
    expect(down.status).toBe(409);
    expect(errorOf(down).message).toBe(roomsHeldMessage(2, 1));
    serviceOf(await send('patch', owner, orgA, path, { roomCount: 2 }));
    expect(await activeUnits(id)).toEqual([2, 3]);
    serviceOf(await send('patch', owner, orgA, path, { roomCount: 4 }));
    expect(await activeUnits(id)).toEqual([1, 2, 3, 4]);
  });

  it('keeps each kind to its own settings', async () => {
    const { id } = await room();
    const asTour = await send('patch', owner, orgA, `/services/${id}`, { name: 'Renamed' });
    expect(asTour.status).toBe(400);
    expect(errorOf(asTour).message).toBe(ACCOMMODATION_OWN_FORM);
    expect(
      (await send('patch', owner, orgA, `/services/${id}/rental`, { itemCount: 3 })).status,
    ).toBe(400);
    const tour = serviceOf(
      await send('post', owner, orgA, '/services', {
        name: `Tour ${short}`,
        durationMinutes: 480,
        defaultCapacity: 10,
        adultPrice: 150000,
      }),
      201,
    );
    const asRoom = await send('patch', owner, orgA, `/services/${tour.id}/accommodation`, {
      roomCount: 3,
    });
    expect(errorOf(asRoom).message).toBe(NOT_ACCOMMODATION);
    const season = await send('post', owner, orgA, `/services/${tour.id}/seasons`, christmas);
    expect(errorOf(season).message).toBe(NOT_ACCOMMODATION);
  });

  it('publishes as any service, and is not offered to guests yet', async () => {
    const { id } = await room();
    expect(serviceOf(await send('post', owner, orgA, `/services/${id}/publish`)).status).toBe(
      'PUBLISHED',
    );
    const res = await request(app).get(`/api/v1/public/organizations/${slugA}`);
    const { services, rentals } = publicCatalogResponseSchema.parse(res.body);
    expect([...services, ...rentals].map((s) => s.id)).not.toContain(id);
  });
});

describe('season prices', () => {
  it('are added, changed and removed, in order of their first night', async () => {
    const { id } = await room();
    const path = `/services/${id}/seasons`;
    for (const season of [holyWeek, peak]) {
      serviceOf(await send('post', owner, orgA, path, season), 201);
    }
    const three = serviceOf(await send('post', owner, orgA, path, christmas), 201);
    const seasons = three.accommodation!.seasons;
    expect(seasons.map(({ id: _id, ...s }) => s)).toEqual([christmas, peak, holyWeek]);

    const changed = { ...christmas, lastNight: '2027-01-02', nightlyPrice: 500000 };
    const first = seasons[0]!.id;
    const after = serviceOf(await send('put', owner, orgA, `${path}/${first}`, changed));
    expect(after.accommodation!.seasons[0]).toEqual({ id: first, ...changed });
    const removed = serviceOf(await send('delete', owner, orgA, `${path}/${first}`));
    expect(removed.accommodation!.seasons.map((s) => s.name)).toEqual(['Peak season', 'Holy Week']);
    const again = await send('delete', owner, orgA, `${path}/${first}`);
    expect(again.status).toBe(404);
    expect(errorOf(again).message).toBe(SEASON_NOT_FOUND);
  });

  it('never overlap one of the same length, even added at the same moment', async () => {
    const { id } = await room();
    const path = `/services/${id}/seasons`;
    const same = { ...holyWeek, name: 'Fiesta', firstNight: '2027-03-28', lastNight: '2027-04-04' };
    const both = await Promise.all([
      send('post', owner, orgA, path, holyWeek),
      send('post', owner, orgA, path, same),
    ]);
    expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
    const refused = errorOf(both.find((r) => r.status === 409)!).message;
    expect([seasonClashMessage('Holy Week'), seasonClashMessage('Fiesta')]).toContain(refused);
    // Changing a season never clashes with itself.
    const kept = serviceOf(
      both.find((r) => r.status === 201)!,
      201,
    ).accommodation!.seasons[0]!;
    const { id: seasonId, ...season } = kept;
    serviceOf(
      await send('put', owner, orgA, `${path}/${seasonId}`, { ...season, name: 'Renamed' }),
    );
  });

  it('have real dates in order, and a limit', async () => {
    const { id } = await room();
    const path = `/services/${id}/seasons`;
    for (const change of [
      { lastNight: '2026-12-19' },
      { lastNight: '2028-01-01' },
      { firstNight: '2026-02-30' },
      { name: '' },
      { nightlyPrice: -1 },
    ]) {
      expect((await send('post', owner, orgA, path, { ...christmas, ...change })).status).toBe(400);
    }
    await db.serviceSeason.createMany({
      data: Array.from({ length: SEASONS_PER_SERVICE_MAX }, (_, i) => {
        const night = new Date(Date.UTC(2028, 0, 1 + i));
        return {
          organizationId: orgA,
          serviceId: id,
          name: `Night ${i}`,
          firstNight: night,
          lastNight: night,
          nightlyPrice: 1,
        };
      }),
    });
    const res = await send('post', owner, orgA, path, christmas);
    expect(res.status).toBe(409);
    expect(errorOf(res).message).toBe(TOO_MANY_SEASONS);
  });

  it('are changed by owners and admins of the organization only', async () => {
    const { id } = await room();
    const other = await room();
    const path = `/services/${id}/seasons`;
    const seasonId = serviceOf(await send('post', owner, orgA, path, christmas), 201).accommodation!
      .seasons[0]!.id;
    const requests: ['post' | 'put' | 'delete', string][] = [
      ['post', ''],
      ['put', `/${seasonId}`],
      ['delete', `/${seasonId}`],
    ];
    for (const [method, tail] of requests) {
      const as = (who: Person, org: string, at = path) =>
        send(method, who, org, `${at}${tail}`, christmas);
      expect((await as(staff, orgA)).status).toBe(403);
      expect((await as(ownerB, orgA)).status).toBe(404);
      // Another business's listing under one's own address.
      expect((await as(ownerB, orgB)).status).toBe(404);
      // One's own season, but of another listing.
      if (tail) {
        expect((await as(owner, orgA, `/services/${other.id}/seasons`)).status).toBe(404);
      }
    }
    expect(
      (await send('patch', staff, orgA, `/services/${id}/accommodation`, { roomCount: 1 })).status,
    ).toBe(403);
    expect(
      (await send('patch', ownerB, orgB, `/services/${id}/accommodation`, { roomCount: 1 })).status,
    ).toBe(404);
    expect(await db.serviceSeason.count({ where: { serviceId: id } })).toBe(1);
  });
});
