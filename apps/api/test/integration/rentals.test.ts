import { randomInt, randomUUID } from 'node:crypto';
import { createCredentialUser } from '@agova/auth';
import {
  errorResponseSchema,
  publicCatalogResponseSchema,
  serviceResponseSchema,
  servicesResponseSchema,
  SERVICES_PER_ORGANIZATION_MAX,
} from '@agova/validation';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { NOT_A_RENTAL, unitsHeldMessage } from '../../src/catalog/rentals';
import {
  NEEDS_WEBSITE_PLAN_FOR_DETAILS,
  RENTAL_NO_FEES,
  RENTAL_OWN_FORM,
} from '../../src/catalog/services';
import { createOrganization } from '../../src/organizations/service';
import { buildTestApp, nextClientIp, WEB_ORIGIN } from '../helpers';
import { integrationDb } from './db';

// Rentals' settings (ADR-0021, task 5) against real PostgreSQL: owners and admins make and change
// a rental with its own endpoints; its hidden units follow "how many you have".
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
const slugA = `rt-${short}`;

beforeAll(async () => {
  [owner, staff, ownerB] = (await Promise.all(['owner', 'staff', 'ownerb'].map(person))) as [
    Person,
    Person,
    Person,
  ];
  orgA = (
    await createOrganization(db, {
      name: `Rentals ${tag}`,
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
  method: 'post' | 'patch' | 'put',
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

/** The Kayak of the boards: 8 kayaks, by the hour or the day, at the beach hut, 07:00-17:00. */
const kayakBody = (extra: object = {}) => ({
  name: `Kayak ${randomUUID().slice(0, 8)}`,
  itemCount: 8,
  guestsPerUnit: 2,
  hourlyPrice: 20000,
  minHours: 2,
  dailyPrice: 90000,
  minDays: 1,
  opensAtMinute: 7 * 60,
  closesAtMinute: 17 * 60,
  place: 'Beach hut',
  heldAtPickup: 'An ID per kayak, returned when it comes back',
  ...extra,
});

async function rental(extra: object = {}) {
  const res = await send('post', owner, orgA, '/services/rentals', kayakBody(extra));
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return serviceResponseSchema.parse(res.body).service;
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

/** A confirmed booking holding `units` of the rental from `days` days ahead, for two hours. */
async function holdUnits(serviceId: string, unitIds: string[], days = 10): Promise<void> {
  const startsAt = new Date(Date.now() + days * 86400000);
  const endsAt = new Date(startsAt.getTime() + 2 * 3600000);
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
        serviceName: 'Kayak',
        listPriceAmount: 40000,
        priceAmount: 40000,
        includedFeesAmount: 0,
        payOnDayAmount: 0,
        totalAmount: 40000,
        rentalServiceId: serviceId,
        rentalStartsAt: startsAt,
        rentalEndsAt: endsAt,
        rentalUnitCount: unitIds.length,
        rentalPeriodUnit: 'HOUR',
      },
      select: { id: true },
    });
    for (const unitId of unitIds) {
      await tx.$executeRaw`
        INSERT INTO rental_hold (id, "organizationId", "serviceId", "bookingId", "unitId", period)
        VALUES (${randomUUID()}::uuid, ${orgA}::uuid, ${serviceId}::uuid, ${booking.id}::uuid,
          ${unitId}::uuid, tstzrange(${startsAt}::timestamptz, ${endsAt}::timestamptz, '[)'))`;
    }
  });
}

describe('making a rental', () => {
  it('makes a draft rental with its settings and one unit per item', async () => {
    const service = await rental({ description: 'Sit-on-top, with paddles and vests.' });
    expect(service).toMatchObject({
      kind: 'RENTAL',
      status: 'DRAFT',
      description: 'Sit-on-top, with paddles and vests.',
      depositPercent: null,
      fees: [],
      rental: {
        itemCount: 8,
        guestsPerUnit: 2,
        hourlyPrice: 20000,
        dailyPrice: 90000,
        minHours: 2,
        minDays: 1,
        opensAtMinute: 420,
        closesAtMinute: 1020,
        place: 'Beach hut',
        heldAtPickup: 'An ID per kayak, returned when it comes back',
      },
    });
    expect(await activeUnits(service.id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    // It is listed with the other services; tours carry no rental settings.
    const list = await request(app).get(api(orgA, '/services')).set('cookie', staff.cookie);
    const { services } = servicesResponseSchema.parse(list.body);
    expect(services.find((s) => s.id === service.id)?.rental?.itemCount).toBe(8);
  });

  it('makes a rental by the day only, with no "held at pick-up" line', async () => {
    const service = await rental({
      hourlyPrice: null,
      minHours: null,
      heldAtPickup: '',
      itemCount: 6,
    });
    expect(service.rental).toMatchObject({ hourlyPrice: null, minHours: null, heldAtPickup: null });
    expect(service.durationMinutes).toBe(1440);
  });

  it('refuses settings that do not fit together', async () => {
    const cases: [object, string][] = [
      [
        { hourlyPrice: null, minHours: null, dailyPrice: null, minDays: null },
        'Rent it by the hour, by the day or both.',
      ],
      [{ minHours: null }, 'Enter the shortest rental in hours.'],
      [{ dailyPrice: null }, 'Enter the price per day.'],
      [{ closesAtMinute: 7 * 60 }, 'Close after it opens.'],
      [{ minHours: 11 }, 'The shortest hour rental must fit between opening and closing.'],
      [{ opensAtMinute: 7 * 60 + 15 }, 'Use the hour or the half hour.'],
      [{ itemCount: 201 }, 'Use at most 200.'],
      [{ place: '' }, 'Enter where guests pick up and return.'],
    ];
    for (const [change, message] of cases) {
      const res = await send('post', owner, orgA, '/services/rentals', kayakBody(change));
      expect(res.status, JSON.stringify(change)).toBe(400);
      expect(JSON.stringify(res.body)).toContain(message);
    }
  });

  it('is for owners and admins of the organization only', async () => {
    expect((await send('post', staff, orgA, '/services/rentals', kayakBody())).status).toBe(403);
    expect((await send('post', ownerB, orgA, '/services/rentals', kayakBody())).status).toBe(404);
  });

  it('keeps descriptions to the Website plan, as for tours', async () => {
    await db.organization.update({ where: { id: orgB }, data: { serviceLimit: 5 } });
    const res = await send(
      'post',
      ownerB,
      orgB,
      '/services/rentals',
      kayakBody({ description: 'Words' }),
    );
    expect(res.status).toBe(403);
    expect(errorOf(res).message).toBe(NEEDS_WEBSITE_PLAN_FOR_DETAILS);
    expect((await send('post', ownerB, orgB, '/services/rentals', kayakBody())).status).toBe(201);
  });

  it('counts toward the service limit', async () => {
    const before = await db.service.count({
      where: { organizationId: orgB, status: { not: 'ARCHIVED' } },
    });
    await db.organization.update({ where: { id: orgB }, data: { serviceLimit: before } });
    const res = await send('post', ownerB, orgB, '/services/rentals', kayakBody());
    expect(res.status).toBe(409);
  });
});

describe('changing a rental', () => {
  it('changes only the settings given, checking them with the rest', async () => {
    const { id } = await rental();
    const res = await send('patch', owner, orgA, `/services/${id}/rental`, {
      hourlyPrice: 25000,
      place: 'Front desk',
      heldAtPickup: null,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(serviceResponseSchema.parse(res.body).service.rental).toMatchObject({
      hourlyPrice: 25000,
      dailyPrice: 90000,
      place: 'Front desk',
      heldAtPickup: null,
    });
    const bad = await send('patch', owner, orgA, `/services/${id}/rental`, {
      closesAtMinute: 8 * 60,
    });
    expect(bad.status).toBe(400);
    expect(errorOf(bad).message).toBe(
      'The shortest hour rental must fit between opening and closing.',
    );
    // Dropping the hourly price and its shortest rental together leaves a day rental.
    const daily = await send('patch', owner, orgA, `/services/${id}/rental`, {
      hourlyPrice: null,
      minHours: null,
    });
    expect(serviceResponseSchema.parse(daily.body).service.durationMinutes).toBe(1440);
  });

  it('adds and removes units as "how many you have" changes, never one held for a rental to come', async () => {
    const { id } = await rental({ itemCount: 3 });
    const units = await db.rentalUnit.findMany({
      where: { serviceId: id },
      orderBy: { number: 'asc' },
    });
    // Units 3 and 2 are booked ahead; unit 1 is free.
    await holdUnits(id, [units[1]!.id, units[2]!.id]);

    const down = await send('patch', owner, orgA, `/services/${id}/rental`, { itemCount: 1 });
    expect(down.status).toBe(409);
    expect(errorOf(down).message).toBe(unitsHeldMessage(2, 1));

    // Down to 2 removes the free one, though it has the lowest number.
    const two = await send('patch', owner, orgA, `/services/${id}/rental`, { itemCount: 2 });
    expect(serviceResponseSchema.parse(two.body).service.rental?.itemCount).toBe(2);
    expect(await activeUnits(id)).toEqual([2, 3]);

    // Up to 4 brings unit 1 back, then adds unit 4.
    const four = await send('patch', owner, orgA, `/services/${id}/rental`, { itemCount: 4 });
    expect(four.status).toBe(200);
    expect(await activeUnits(id)).toEqual([1, 2, 3, 4]);
  });

  it('keeps tours and rentals to their own settings', async () => {
    const { id } = await rental();
    const asTour = await send('patch', owner, orgA, `/services/${id}`, { name: 'Renamed' });
    expect(asTour.status).toBe(400);
    expect(errorOf(asTour).message).toBe(RENTAL_OWN_FORM);
    const fees = await send('put', owner, orgA, `/services/${id}/fees`, {
      fees: [{ name: 'Eco fee', amount: 5000, collection: 'PAY_ON_DAY' }],
    });
    expect(fees.status).toBe(400);
    expect(errorOf(fees).message).toBe(RENTAL_NO_FEES);

    const tour = await send('post', owner, orgA, '/services', {
      name: `Tour ${short}`,
      durationMinutes: 480,
      defaultCapacity: 10,
      adultPrice: 150000,
    });
    const tourId = serviceResponseSchema.parse(tour.body).service.id;
    const asRental = await send('patch', owner, orgA, `/services/${tourId}/rental`, {
      itemCount: 3,
    });
    expect(asRental.status).toBe(400);
    expect(errorOf(asRental).message).toBe(NOT_A_RENTAL);
  });

  it('is for owners and admins of the organization only', async () => {
    const { id } = await rental();
    expect(
      (await send('patch', staff, orgA, `/services/${id}/rental`, { itemCount: 2 })).status,
    ).toBe(403);
    expect(
      (await send('patch', ownerB, orgB, `/services/${id}/rental`, { itemCount: 2 })).status,
    ).toBe(404);
  });
});

describe('publishing a rental', () => {
  it('publishes and archives as any service, and is public only while published', async () => {
    const { id } = await rental();
    const published = await send('post', owner, orgA, `/services/${id}/publish`);
    expect(serviceResponseSchema.parse(published.body).service.status).toBe('PUBLISHED');
    const listed = async () => {
      const catalog = await request(app).get(`/api/v1/public/organizations/${slugA}`);
      const { services, rentals } = publicCatalogResponseSchema.parse(catalog.body);
      // Never among the trips, which are booked on a departure.
      expect(services.map((s) => s.id)).not.toContain(id);
      return rentals.some((r) => r.id === id);
    };
    expect(await listed()).toBe(true);
    const archived = await send('post', owner, orgA, `/services/${id}/archive`);
    expect(serviceResponseSchema.parse(archived.body).service.status).toBe('ARCHIVED');
    expect(await listed()).toBe(false);
  });

  it('closes dates as a tour does', async () => {
    const { id } = await rental();
    const date = new Date(Date.now() + 20 * 86400000).toISOString().slice(0, 10);
    const res = await send('put', owner, orgA, `/services/${id}/closed-dates/${date}`, {
      note: 'Typhoon',
    });
    expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
  });
});
