import { randomUUID } from 'node:crypto';
import { createCredentialUser } from '@agova/auth';
import {
  bookingResponseSchema,
  bookingsResponseSchema,
  errorResponseSchema,
  overviewReportSchema,
  rentalOutageClashResponseSchema,
  rentalOutageResponseSchema,
  serviceResponseSchema,
  SERVICES_PER_ORGANIZATION_MAX,
  stayAvailabilityResponseSchema,
  stayNightsResponseSchema,
  type StayAvailability,
} from '@agova/validation';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  HOUSE_NOT_FREE,
  STAY_ARCHIVED,
  STAY_CHECK_IN_PASSED,
  STAY_TOO_FAR_AHEAD,
  stayClosedMessage,
  stayFreeMessage,
} from '../../src/bookings/stays';
import { HOUSE_OUT_BY_ROOM, tooManyRoomsOutMessage } from '../../src/bookings/rental-outages';
import {
  HOUSE_HAS_BOOKINGS,
  HOUSE_IS_ROOM,
  HOUSE_NOT_ONE,
  ROOM_ARCHIVED,
  ROOM_IN_OTHER_HOUSE,
  ROOM_IS_HOUSE,
} from '../../src/catalog/house-rooms';
import { HOUSE_IS_ONE, NOT_ACCOMMODATION } from '../../src/catalog/accommodation';
import { NOT_A_RENTAL } from '../../src/catalog/rentals';
import { startOfLocalDay, toLocal } from '../../src/departures/local-time';
import { createOrganization } from '../../src/organizations/service';
import { buildTestApp, nextClientIp, WEB_ORIGIN } from '../helpers';
import { integrationDb } from './db';

// Staff bookings of rooms by the night, closed nights and rooms out of use (ADR-0022 decisions 4
// to 9) against real PostgreSQL, with bookings racing for the last room.
//   Org A (Asia/Manila): owner, staff.   Org B: ownerB.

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
const slugA = `sb-${short}`;

beforeAll(async () => {
  [owner, staff, ownerB] = (await Promise.all(['owner', 'staff', 'ownerb'].map(person))) as [
    Person,
    Person,
    Person,
  ];
  orgA = (
    await createOrganization(db, {
      name: `Stay bookings ${tag}`,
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
  await db.rentalOutage.deleteMany({ where: { organizationId: { in: orgIds } } });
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

/** A local date `days` from today, in the organization's timezone. */
const ahead = (days: number) =>
  toLocal(new Date(Date.now() + days * 86_400_000), 'Asia/Manila').date;

async function room(extra: object = {}, publish = true): Promise<string> {
  const res = await send('post', owner, orgA, '/services/accommodation', gardenBody(extra));
  expect(res.status).toBe(201);
  const { id } = serviceResponseSchema.parse(res.body).service;
  if (publish) {
    const done = await send('post', owner, orgA, `/services/${id}/publish`);
    expect(done.status).toBe(200);
  }
  return id;
}

const stayBody = (serviceId: string, from: number, to: number, extra: object = {}) => ({
  idempotencyKey: randomUUID(),
  serviceId,
  checkIn: ahead(from),
  checkOut: ahead(to),
  rooms: 1,
  adults: 2,
  source: 'PHONE',
  guest: { name: 'Carlo Mendoza', phone: '+63 917 555 0118' },
  ...extra,
});

const book = (serviceId: string, from: number, to: number, extra: object = {}, who = staff) =>
  send('post', who, orgA, '/bookings/stays', stayBody(serviceId, from, to, extra));

async function booked(...args: Parameters<typeof book>) {
  const res = await book(...args);
  expect(res.body).not.toHaveProperty('error');
  expect(res.status).toBe(201);
  return bookingResponseSchema.parse(res.body).booking;
}

async function freeFor(serviceId: string, from: number, to: number): Promise<StayAvailability> {
  const res = await request(app)
    .get(api(orgA, `/services/${serviceId}/stay-availability`))
    .query({ checkIn: ahead(from), checkOut: ahead(to) })
    .set('cookie', staff.cookie);
  expect(res.status).toBe(200);
  return stayAvailabilityResponseSchema.parse(res.body).availability;
}

const takeOut = (serviceId: string, first: number, last: number, count = 1) =>
  send('post', staff, orgA, `/services/${serviceId}/outages`, {
    idempotencyKey: randomUUID(),
    count,
    startDate: ahead(first),
    lastDate: ahead(last),
    note: 'Sold on Airbnb',
  });

const cancel = (id: string) =>
  send('post', staff, orgA, `/bookings/${id}/cancel`, { reason: 'Guest cancelled' });

/** Every hold on the listing's rooms with the room's number, for looking behind the counts. */
const holdsOf = (serviceId: string) =>
  db.$queryRaw<{ bookingId: string | null; number: number }[]>`
    SELECT h."bookingId", u.number FROM rental_hold h JOIN rental_unit u ON u.id = h."unitId"
    WHERE h."unitServiceId" = ${serviceId}::uuid ORDER BY lower(h.period), u.number`;

describe('booking a stay', () => {
  it('charges each night at its own price, with a fee for each extra adult', async () => {
    const id = await room();
    const season = await send('post', owner, orgA, `/services/${id}/seasons`, {
      name: 'Christmas',
      firstNight: ahead(22),
      lastNight: ahead(30),
      nightlyPrice: 450000,
    });
    expect(season.status).toBe(201);
    const booking = await booked(id, 20, 23, { adults: 3 });
    expect(booking).toMatchObject({
      status: 'CONFIRMED',
      departure: null,
      rental: null,
      depositAmount: null,
      adults: 3,
      children: 0,
      stay: {
        serviceId: id,
        checkIn: ahead(20),
        checkOut: ahead(23),
        nights: 3,
        rooms: 1,
        checkInMinute: 14 * 60,
        checkOutMinute: 11 * 60,
        refundDays: 14,
        place: 'Corong-Corong, El Nido',
      },
    });
    // Two nights at 3,000, one at 4,500, and one extra adult for three nights at 500.
    expect(booking.price.totalAmount).toBe(1200000);
    expect(booking.price.lines.map((l) => [l.kind, l.quantity, l.unitAmount])).toEqual([
      ['NIGHT', 1, 300000],
      ['NIGHT', 1, 300000],
      ['NIGHT', 1, 450000],
      ['EXTRA_ADULT', 3, 50000],
    ]);
    // Children don't pay, and later price changes don't touch the booking.
    const family = await booked(id, 20, 21, { adults: 2, children: 1 });
    expect(family.price.totalAmount).toBe(300000);
    await send('patch', owner, orgA, `/services/${id}/accommodation`, {
      nightlyPrice: 999900,
      checkInMinute: 15 * 60,
    });
    const again = await request(app)
      .get(api(orgA, `/bookings/${booking.id}`))
      .set('cookie', staff.cookie);
    expect(bookingResponseSchema.parse(again.body).booking).toMatchObject({
      price: { totalAmount: 1200000 },
      stay: { checkInMinute: 14 * 60 },
    });
  });

  it('keeps no refund terms without a deposit, and takes a price override with a reason', async () => {
    const id = await room({ depositPercent: null, refundDays: null });
    const booking = await booked(id, 5, 6, {
      priceOverride: { amount: 200000, reason: 'Friend of the owner' },
    });
    expect(booking.stay?.refundDays).toBeNull();
    expect(booking.price).toMatchObject({
      listPriceAmount: 300000,
      totalAmount: 200000,
      overrideReason: 'Friend of the owner',
    });
  });

  it('counts free rooms by the night, and lets a guest arrive the day another leaves', async () => {
    const id = await room();
    await booked(id, 10, 12);
    expect(await freeFor(id, 10, 13)).toEqual({
      roomCount: 2,
      free: 1,
      nights: [
        { night: ahead(10), free: 1, closed: false },
        { night: ahead(11), free: 1, closed: false },
        { night: ahead(12), free: 2, closed: false },
      ],
    });
    await booked(id, 12, 14, { rooms: 2, adults: 4 });
    const full = await book(id, 11, 13);
    expect(full.status).toBe(409);
    expect(errorOf(full).message).toBe(stayFreeMessage(0, 1));
    const two = await book(id, 10, 11, { rooms: 2 });
    expect(errorOf(two).message).toBe(stayFreeMessage(1, 2));
  });

  it('gives the last room to one of the bookings made at the same moment', async () => {
    const id = await room({ roomCount: 3 });
    const results = await Promise.all(
      Array.from({ length: 6 }, (_, i) => book(id, 30 + (i % 2), 33, { adults: 1 })),
    );
    expect(results.map((r) => r.status).sort()).toEqual([201, 201, 201, 409, 409, 409]);
    for (const r of results.filter((x) => x.status === 409)) {
      expect(errorOf(r).message).toBe(stayFreeMessage(0, 1));
    }
    expect(new Set((await holdsOf(id)).map((h) => h.number)).size).toBe(3);
  });

  it('moves stays between rooms when no one room is free for the whole stay', async () => {
    const id = await room();
    const first = await booked(id, 40, 41); // Room 1.
    const second = await booked(id, 41, 42); // Room 1.
    const third = await booked(id, 41, 42); // Room 2.
    expect((await cancel(second.id)).status).toBe(200);
    expect(await holdsOf(id)).toEqual([
      { bookingId: first.id, number: 1 },
      { bookingId: third.id, number: 2 },
    ]);
    // Free each night, but in different rooms.
    expect((await freeFor(id, 40, 42)).free).toBe(1);
    const long = await booked(id, 40, 42);
    const holds = await holdsOf(id);
    expect(holds).toHaveLength(3);
    const roomOf = (b: string) => holds.find((h) => h.bookingId === b)?.number;
    expect(roomOf(first.id)).toBe(roomOf(third.id));
    expect(roomOf(long.id)).not.toBe(roomOf(first.id));
    expect((await book(id, 40, 41)).status).toBe(409);
  });

  it('answers a repeated request with its booking, and refuses its key for another', async () => {
    const id = await room({ roomCount: 1 });
    const body = stayBody(id, 50, 52);
    const post = (b: object) => send('post', staff, orgA, '/bookings/stays', b);
    const both = await Promise.all([post(body), post(body)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 201]);
    const ids = both.map((r) => bookingResponseSchema.parse(r.body).booking.id);
    expect(ids[0]).toBe(ids[1]);
    for (const change of [{ checkOut: ahead(53) }, { children: 1 }, { rooms: 2 }]) {
      const other = await post({ ...body, ...change });
      expect(other.status).toBe(409);
      expect(errorOf(other).message).toContain('idempotency key');
    }
  });

  it('refuses stays the listing does not take', async () => {
    const id = await room({ minNights: 2 });
    const cases: [ReturnType<typeof book>, number, string][] = [
      [book(id, 5, 6), 400, 'The shortest stay is 2 nights.'],
      [book(id, 5, 7, { rooms: 3 }), 400, 'There are 2 rooms like this.'],
      [
        book(id, 5, 7, { adults: 3, children: 1 }),
        400,
        'This takes at most 3 guests, children included.',
      ],
      [book(id, 5, 5), 400, 'Check-out is after check-in.'],
      [book(id, 5, 7, { adults: 0 }), 400, 'Add at least one adult.'],
      [book(id, -1, 2), 409, STAY_CHECK_IN_PASSED],
      [book(id, 3000, 3002), 400, STAY_TOO_FAR_AHEAD],
    ];
    for (const [sent, status, message] of cases) {
      const res = await sent;
      expect(res.status).toBe(status);
      expect(JSON.stringify(res.body)).toContain(message);
    }
    expect(await holdsOf(id)).toEqual([]);
    // Staff book tonight at any time of the day.
    await booked(id, 0, 2);
    await send('post', owner, orgA, `/services/${id}/archive`);
    expect(errorOf(await book(id, 5, 7)).message).toBe(STAY_ARCHIVED);
  });

  it('keeps rooms and rentals apart', async () => {
    const id = await room();
    const asRental = await send('post', staff, orgA, '/bookings/rentals', {
      idempotencyKey: randomUUID(),
      serviceId: id,
      date: ahead(5),
      startTime: '09:00',
      unit: 'DAY',
      length: 1,
      count: 1,
      guests: 1,
      source: 'PHONE',
      guest: { name: 'Carlo', phone: '+63 917 555 0118' },
    });
    expect(asRental.status).toBe(400);
    expect(errorOf(asRental).message).toBe(NOT_A_RENTAL);
    const rental = await send('post', owner, orgA, '/services/rentals', {
      name: `Scooter ${randomUUID().slice(0, 8)}`,
      itemCount: 1,
      guestsPerUnit: 2,
      dailyPrice: 50000,
      minDays: 1,
      opensAtMinute: 480,
      closesAtMinute: 1080,
      place: 'El Nido',
    });
    expect(rental.status).toBe(201);
    const asStay = await book(serviceResponseSchema.parse(rental.body).service.id, 5, 6);
    expect(asStay.status).toBe(400);
    expect(errorOf(asStay).message).toBe(NOT_ACCOMMODATION);
  });

  it('is only for the business the listing belongs to', async () => {
    const id = await room();
    const body = stayBody(id, 5, 6);
    expect((await send('post', ownerB, orgA, '/bookings/stays', body)).status).toBe(404);
    expect((await send('post', ownerB, orgB, '/bookings/stays', body)).status).toBe(404);
    const free = await request(app)
      .get(api(orgB, `/services/${id}/stay-availability`))
      .query({ checkIn: ahead(5), checkOut: ahead(6) })
      .set('cookie', ownerB.cookie);
    expect(free.status).toBe(404);
    const signedOut = await request(app)
      .post(api(orgA, '/bookings/stays'))
      .set('origin', WEB_ORIGIN)
      .send(body);
    expect(signedOut.status).toBe(401);
    expect(await holdsOf(id)).toEqual([]);
  });

  it('is listed and exported with the others, and frees its room when cancelled', async () => {
    const id = await room({ roomCount: 1 });
    const booking = await booked(id, 60, 62);
    const at = { from: ahead(60), to: ahead(62) };
    const list = await request(app)
      .get(api(orgA, '/bookings'))
      .query(at)
      .set('cookie', staff.cookie);
    expect(bookingsResponseSchema.parse(list.body).bookings.map((b) => b.id)).toContain(booking.id);
    const csv = await request(app)
      .get(api(orgA, '/bookings/export'))
      .query(at)
      .set('cookie', owner.cookie);
    expect(csv.status).toBe(200);
    expect(csv.text).toContain(`${ahead(60)},14:00`);
    expect(csv.text).toMatch(new RegExp(`,${ahead(62)} 11:00,1\\r\\n`));

    const early = await send('post', staff, orgA, `/bookings/${booking.id}/status`, {
      status: 'COMPLETED',
    });
    expect(early.status).toBe(409);
    expect(errorOf(early).message).toBe('This stay has not started yet.');
    expect((await cancel(booking.id)).status).toBe(200);
    expect(await holdsOf(id)).toEqual([]);
    await booked(id, 60, 62);
  });
});

describe('closed nights', () => {
  const close = (id: string, day: number) =>
    send('put', owner, orgA, `/services/${id}/closed-dates/${ahead(day)}`, { note: '' });

  it('take no new stay, but a guest may leave that morning, and stays made stay', async () => {
    const id = await room();
    const made = await booked(id, 70, 73);
    expect((await close(id, 71)).status).toBe(200);
    expect((await freeFor(id, 70, 72)).nights).toEqual([
      { night: ahead(70), free: 1, closed: false },
      { night: ahead(71), free: 1, closed: true },
    ]);
    const across = await book(id, 70, 73);
    expect(across.status).toBe(409);
    expect(errorOf(across).message).toBe(stayClosedMessage([ahead(71)]));
    await booked(id, 70, 71);
    await booked(id, 72, 73);
    const kept = await db.booking.findUniqueOrThrow({ where: { id: made.id } });
    expect(kept.status).toBe('CONFIRMED');
    await send('delete', owner, orgA, `/services/${id}/closed-dates/${ahead(71)}`);
    await booked(id, 71, 72);
  });

  it('close together for a whole range, or not at all', async () => {
    const id = await room();
    const range = (from: number, to: number, serviceId = id) =>
      send('put', owner, orgA, `/services/${serviceId}/closed-dates/${ahead(from)}`, {
        note: 'Repainting',
        through: ahead(to),
      });
    expect((await range(100, 103)).status).toBe(200);
    expect((await freeFor(id, 99, 105)).nights.map((n) => n.closed)).toEqual([
      false,
      true,
      true,
      true,
      true,
      false,
    ]);
    for (const [from, to] of [
      [110, 109],
      [110, 300],
    ] as const) {
      expect((await range(from, to)).status).toBe(400);
    }
    expect((await freeFor(id, 109, 112)).nights.some((n) => n.closed)).toBe(false);
    const byStaff = await send('put', staff, orgA, `/services/${id}/closed-dates/${ahead(5)}`, {});
    expect(byStaff.status).toBe(403);
  });
});

describe('rooms out of use', () => {
  it('close whole nights, tonight too, until they are back in use', async () => {
    const id = await room();
    const out = await takeOut(id, 0, 1, 2);
    expect(out.status).toBe(201);
    const { outage } = rentalOutageResponseSchema.parse(out.body);
    expect(outage).toMatchObject({
      count: 2,
      state: 'NOW',
      startDate: ahead(0),
      lastDate: ahead(1),
    });
    expect((await freeFor(id, 0, 3)).nights.map((n) => n.free)).toEqual([0, 0, 2]);
    expect((await book(id, 0, 1)).status).toBe(409);
    await booked(id, 2, 3);
    // Back today: tonight can be booked again.
    const back = await send('delete', staff, orgA, `/services/${id}/outages/${outage.id}`);
    expect(back.status).toBe(204);
    await booked(id, 0, 1);
  });

  it('that started on an earlier day are back from tonight', async () => {
    const id = await room({ roomCount: 1 });
    const outageId = randomUUID();
    const midnight = (days: number) => startOfLocalDay(ahead(days), 'Asia/Manila');
    await db.$transaction([
      db.rentalOutage.create({
        data: {
          id: outageId,
          organizationId: orgA,
          serviceId: id,
          unitCount: 1,
          startsAt: midnight(-2),
          endsAt: midnight(6),
          note: '',
        },
      }),
      db.$executeRaw`
        INSERT INTO rental_hold (id, "organizationId", "serviceId", "outageId", "unitId", period)
        SELECT ${randomUUID()}::uuid, u."organizationId", u."serviceId", ${outageId}::uuid, u.id,
          tstzrange(${midnight(-2)}, ${midnight(6)}, '[)')
        FROM rental_unit u WHERE u."serviceId" = ${id}::uuid`,
    ]);
    expect((await book(id, 0, 1)).status).toBe(409);
    const back = await send('delete', staff, orgA, `/services/${id}/outages/${outageId}`);
    expect(back.status).toBe(204);
    await booked(id, 0, 1);
    const row = await db.rentalOutage.findUniqueOrThrow({ where: { id: outageId } });
    expect(row.endsAt && toLocal(row.endsAt, 'Asia/Manila')).toMatchObject({
      date: ahead(0),
      time: '00:00',
    });
  });

  it('are refused, with the stays in the way, when too few are free', async () => {
    const id = await room();
    const booking = await booked(id, 80, 82);
    expect(errorOf(await takeOut(id, 80, 80, 3)).message).toBe(tooManyRoomsOutMessage(2));
    const res = await takeOut(id, 79, 81, 2);
    expect(res.status).toBe(409);
    const { clash } = rentalOutageClashResponseSchema.parse(res.body);
    expect(clash).toMatchObject({
      localDate: ahead(80),
      free: 1,
      most: 1,
      lastDate: ahead(79),
      bookingCount: 1,
    });
    expect(clash.bookings[0]).toMatchObject({
      id: booking.id,
      localDate: ahead(80),
      returnDate: ahead(82),
    });
    expect((await takeOut(id, 79, 81)).status).toBe(201);
  });

  it('and a booking racing for the last room: only one gets it', async () => {
    for (let i = 0; i < 4; i++) {
      const id = await room({ roomCount: 1 });
      const [stay, out] = await Promise.all([book(id, 90, 92), takeOut(id, 91, 93)]);
      expect([stay.status, out.status].sort()).toEqual([201, 409]);
    }
  });
});

describe('nights in Bookings and the Overview', () => {
  const nightsOf = async (id: string, from: number, to: number, who = staff, org = orgA) => {
    const res = await request(app)
      .get(api(org, '/bookings/stay-nights'))
      .query({ from: ahead(from), to: ahead(to), serviceId: id })
      .set('cookie', who.cookie);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return stayNightsResponseSchema.parse(res.body).accommodation;
  };

  it('counts each night: free, booked, out of use, closed and in season', async () => {
    const id = await room({ roomCount: 3 });
    await booked(id, 80, 82, { rooms: 2, adults: 3 });
    const out = await send('post', staff, orgA, `/services/${id}/outages`, {
      idempotencyKey: randomUUID(),
      count: 1,
      startDate: ahead(81),
      lastDate: ahead(82),
      note: 'Aircon',
    });
    expect(out.status, JSON.stringify(out.body)).toBe(201);
    await send('put', owner, orgA, `/services/${id}/closed-dates/${ahead(83)}`, { note: '' });
    const season = await send('post', owner, orgA, `/services/${id}/seasons`, {
      name: 'Holiday',
      firstNight: ahead(80),
      lastNight: ahead(80),
      nightlyPrice: 450_000,
    });
    expect(season.status).toBe(201);

    const [garden, ...rest] = await nightsOf(id, 80, 83);
    expect(rest).toEqual([]);
    expect(garden).toMatchObject({ serviceId: id, roomCount: 3, guestsPerRoom: 3 });
    const plain = { closed: false, season: false };
    expect(garden?.nights).toEqual([
      { ...plain, night: ahead(80), free: 1, booked: 2, outOfUse: 0, season: true },
      { ...plain, night: ahead(81), free: 0, booked: 2, outOfUse: 1 },
      // The guests left that morning.
      { ...plain, night: ahead(82), free: 2, booked: 0, outOfUse: 1 },
      { ...plain, night: ahead(83), free: 3, booked: 0, outOfUse: 0, closed: true },
    ]);
    expect(garden?.outages).toHaveLength(1);
    // Its last night was the day before: it still shows until midday.
    const [after] = await nightsOf(id, 83, 84);
    expect(after?.outages).toHaveLength(1);
    expect((await nightsOf(id, 84, 85))[0]?.outages).toEqual([]);
  });

  it('leaves out archived rooms, and never shows another organization’s', async () => {
    const id = await room();
    expect(await nightsOf(id, 1, 2, ownerB, orgB)).toEqual([]);
    const across = await request(app)
      .get(api(orgA, '/bookings/stay-nights'))
      .query({ from: ahead(1), to: ahead(2) })
      .set('cookie', ownerB.cookie);
    expect(across.status).toBe(404);
    await send('post', owner, orgA, `/services/${id}/archive`);
    expect(await nightsOf(id, 1, 2)).toEqual([]);
  });

  it('counts a stay as upcoming and popular, with its rooms and nights in the newest', async () => {
    const overview = async () => {
      const res = await request(app)
        .get(api(orgA, '/reports/overview'))
        .query({ period: '7d' })
        .set('cookie', owner.cookie);
      return overviewReportSchema.parse(res.body);
    };
    const id = await room();
    const before = await overview();
    const stay = await booked(id, 2, 4, { rooms: 2, adults: 3, children: 1 });
    const after = await overview();
    expect(after.upcoming.bookings).toBe(before.upcoming.bookings + 1);
    expect(after.upcoming.guests).toBe(before.upcoming.guests + 4);
    expect(after.recentBookings[0]).toMatchObject({
      id: stay.id,
      serviceKind: 'ACCOMMODATION',
      rental: null,
      stay: { rooms: 2, checkIn: ahead(2), checkOut: ahead(4) },
    });
  });
});

describe('an entire house, whole and by the room (decision 14)', () => {
  const houseBody = {
    name: `Palm House ${short}`,
    roomCount: 1,
    guestsPerRoom: 8,
    adultsIncluded: 6,
    nightlyPrice: 900000,
  };
  const link = (houseId: string, roomServiceId: string, who = owner, org = orgA) =>
    send('post', who, org, `/services/${houseId}/house-rooms`, { roomServiceId });
  const unlink = (houseId: string, roomId: string, who = owner, org = orgA) =>
    send('delete', who, org, `/services/${houseId}/house-rooms/${roomId}`);
  const units = (serviceId: string) =>
    db.rentalUnit.count({ where: { serviceId, removedAt: null } });

  /** A house made of these many rooms of each type. */
  async function house(...counts: number[]): Promise<{ id: string; rooms: string[] }> {
    const id = await room(houseBody);
    const rooms: string[] = [];
    for (const roomCount of counts) {
      const roomId = await room({ roomCount });
      expect((await link(id, roomId)).status).toBe(200);
      rooms.push(roomId);
    }
    return { id, rooms };
  }

  it('gives up its own unit for its rooms, and gets it back without any', async () => {
    const id = await room(houseBody);
    const queen = await room({ roomCount: 1 });
    const family = await room({ roomCount: 2 });
    expect(await units(id)).toBe(1);
    expect((await link(id, queen)).status).toBe(200);
    const res = await link(id, family);
    const { service } = serviceResponseSchema.parse(res.body);
    expect(service.accommodation?.houseRooms.map((r) => r.serviceId).sort()).toEqual(
      [queen, family].sort(),
    );
    expect(await units(id)).toBe(0);
    const ofRoom = await request(app)
      .get(api(orgA, `/services/${queen}`))
      .set('cookie', staff.cookie);
    expect(serviceResponseSchema.parse(ofRoom.body).service.accommodation?.house).toEqual({
      serviceId: id,
      name: houseBody.name,
    });
    // Adding it twice changes nothing.
    expect((await link(id, queen)).status).toBe(200);

    expect((await unlink(id, queen)).status).toBe(200);
    expect(await units(id)).toBe(0);
    expect((await unlink(id, family)).status).toBe(200);
    expect(await units(id)).toBe(1);
    expect((await unlink(id, family)).status).toBe(404);
  });

  it('refuses rooms that cannot be in the house', async () => {
    const { id, rooms } = await house(1);
    const other = await house(1);
    const errors = async (houseId: string, roomId: string) => {
      const res = await link(houseId, roomId);
      return [res.status, errorOf(res).message];
    };
    expect(await errors(id, other.rooms[0]!)).toEqual([409, ROOM_IN_OTHER_HOUSE]);
    expect(await errors(id, other.id)).toEqual([409, ROOM_IS_HOUSE]);
    expect(await errors(rooms[0]!, await room())).toEqual([409, HOUSE_IS_ROOM]);
    expect(await errors(await room({ roomCount: 2 }), await room())).toEqual([409, HOUSE_NOT_ONE]);
    expect((await link(id, id)).status).toBe(400);
    const archived = await room();
    await send('post', owner, orgA, `/services/${archived}/archive`);
    expect(await errors(id, archived)).toEqual([409, ROOM_ARCHIVED]);
  });

  it('is changed by owners only, and never across organizations', async () => {
    const { id, rooms } = await house(1);
    const spare = await room();
    expect((await link(id, spare, staff)).status).toBe(403);
    expect((await unlink(id, rooms[0]!, staff)).status).toBe(403);
    expect((await link(id, spare, ownerB)).status).toBe(404);
    expect((await link(id, spare, ownerB, orgB)).status).toBe(404);
    expect((await unlink(id, rooms[0]!, ownerB, orgB)).status).toBe(404);
    // A room of another organization is not found from this one either.
    const theirs = await send('post', ownerB, orgB, '/services/accommodation', gardenBody());
    const { id: theirRoom } = serviceResponseSchema.parse(theirs.body).service;
    expect((await link(id, theirRoom)).status).toBe(404);
    expect(await units(id)).toBe(0);
  });

  it('holds every room when booked, sold and priced as one house', async () => {
    const { id, rooms } = await house(1, 2);
    const stay = await booked(id, 10, 12, { adults: 8 });
    expect(stay.stay).toMatchObject({ serviceId: id, rooms: 1, nights: 2 });
    // Two nights at 9,000, and two adults above the six included, each night.
    expect(stay.price.totalAmount).toBe(2 * 900000 + 2 * 2 * 50000);
    expect(await holdsOf(rooms[0]!)).toHaveLength(1);
    expect(await holdsOf(rooms[1]!)).toHaveLength(2);
    for (const roomId of rooms) expect((await freeFor(roomId, 10, 12)).free).toBe(0);
    expect((await freeFor(id, 10, 12)).free).toBe(0);

    const refused = await book(rooms[1]!, 11, 13);
    expect([refused.status, errorOf(refused).message]).toEqual([409, stayFreeMessage(0, 1)]);
    const again = await book(id, 11, 13);
    expect([again.status, errorOf(again).message]).toEqual([409, HOUSE_NOT_FREE]);
    expect((await book(id, 10, 12, { rooms: 2 })).status).toBe(400);
    // The night it ends is free again.
    await booked(rooms[0]!, 12, 13);

    await cancel(stay.id);
    for (const roomId of rooms) await booked(roomId, 10, 12);
  });

  it('is closed by one room booked or out of use, and the other rooms stay open', async () => {
    const { id, rooms } = await house(1, 1);
    const [queen, family] = rooms as [string, string];
    const guest = await booked(queen, 20, 22);
    expect((await freeFor(id, 19, 23)).nights.map((n) => n.free)).toEqual([1, 0, 0, 1]);
    expect((await book(id, 21, 23)).status).toBe(409);
    expect((await freeFor(family, 20, 22)).free).toBe(1);
    await cancel(guest.id);
    expect((await freeFor(id, 20, 22)).free).toBe(1);

    expect((await takeOut(family, 20, 20)).status).toBe(201);
    expect((await freeFor(id, 20, 22)).nights.map((n) => n.free)).toEqual([0, 1]);
    const whole = await takeOut(id, 25, 25);
    expect([whole.status, errorOf(whole).message]).toEqual([409, HOUSE_OUT_BY_ROOM]);
  });

  it('names the house’s booking when a room cannot be taken out of use', async () => {
    const { id, rooms } = await house(1, 1);
    const stay = await booked(id, 20, 22);
    const res = await takeOut(rooms[0]!, 21, 21);
    expect(res.status).toBe(409);
    const { clash } = rentalOutageClashResponseSchema.parse(res.body);
    expect(clash.bookings).toEqual([expect.objectContaining({ id: stay.id, count: 1 })]);
  });

  it('closes a night only on the listing it is set on', async () => {
    const { id, rooms } = await house(1);
    const path = `/services/${rooms[0]}/closed-dates/${ahead(15)}`;
    const closed = await send('put', owner, orgA, path, { note: 'Whole house only' });
    expect(closed.status).toBe(200);
    expect((await book(rooms[0]!, 15, 16)).status).toBe(409);
    await booked(id, 15, 16);
  });

  it('keeps its rooms while it has a booking not over', async () => {
    const { id, rooms } = await house(1, 1);
    const spare = await room();
    const stay = await booked(id, 30, 31);
    const path = `/services/${rooms[0]}/accommodation`;
    for (const res of [
      await link(id, spare),
      await unlink(id, rooms[0]!),
      await send('patch', owner, orgA, path, { roomCount: 2 }),
    ]) {
      expect([res.status, errorOf(res).message]).toEqual([409, HOUSE_HAS_BOOKINGS]);
    }
    // Other settings still save, the unchanged room count among them.
    const saved = await send('patch', owner, orgA, path, { roomCount: 1, nightlyPrice: 380000 });
    expect(saved.status).toBe(200);
    await cancel(stay.id);
    expect((await send('patch', owner, orgA, path, { roomCount: 2 })).status).toBe(200);
    const own = `/services/${id}/accommodation`;
    expect((await send('patch', owner, orgA, own, { roomCount: 1 })).status).toBe(200);
    const two = await send('patch', owner, orgA, own, { roomCount: 2 });
    expect([two.status, errorOf(two).message]).toEqual([409, HOUSE_IS_ONE]);
    expect((await link(id, spare)).status).toBe(200);
  });

  it('still says one house after its rooms change', async () => {
    const { id, rooms } = await house(2);
    const stay = await booked(id, 40, 41);
    await cancel(stay.id);
    expect((await unlink(id, rooms[0]!)).status).toBe(200);
    const res = await request(app)
      .get(api(orgA, `/bookings/${stay.id}`))
      .set('cookie', staff.cookie);
    expect(bookingResponseSchema.parse(res.body).booking.stay?.rooms).toBe(1);
  });

  it('never sells the house and one of its rooms for one night, booked at the same moment', async () => {
    const { id, rooms } = await house(1, 2);
    const [queen, family] = rooms as [string, string];
    for (let round = 0; round < 4; round++) {
      const at = 50 + round * 3;
      const tries = await Promise.all([
        book(id, at, at + 2),
        book(queen, at, at + 1),
        book(family, at + 1, at + 2),
        book(id, at + 1, at + 2),
        book(family, at, at + 2, { rooms: 2, adults: 4 }),
        takeOut(queen, at + 1, at + 1),
      ]);
      // Each is made or refused, never an error.
      for (const res of tries) expect([201, 409]).toContain(res.status);
      const made = (i: number) => tries[i]!.status === 201;
      const houseMade = made(0) || made(3);
      expect(tries.some((res) => res.status === 201)).toBe(true);
      if (made(0)) expect([1, 2, 3, 4, 5].filter(made)).toEqual([]);
      if (houseMade) expect([2, 4, 5].filter(made)).toEqual([]);
      if (made(4)) expect(made(2)).toBe(false);
    }
  });

  it('does not deadlock when rooms join or leave while it is booked', async () => {
    const { id, rooms } = await house(1);
    const spare = await room({ roomCount: 1 });
    const tries = await Promise.all([
      book(id, 70, 71),
      link(id, spare),
      book(spare, 70, 71),
      book(rooms[0]!, 70, 71),
      send('patch', owner, orgA, `/services/${rooms[0]}/accommodation`, { roomCount: 2 }),
    ]);
    for (const res of tries) expect([200, 201, 409]).toContain(res.status);
    if (tries[0].status === 201) {
      // The house's booking holds every room it has now.
      const held = await db.rentalHold.count({ where: { serviceId: id } });
      const roomsNow = await db.houseRoom.findMany({ where: { houseServiceId: id } });
      const have = await db.rentalUnit.count({
        where: { serviceId: { in: roomsNow.map((r) => r.roomServiceId) }, removedAt: null },
      });
      expect(held).toBe(have);
    }
  });

  it('shows the house and its rooms in Bookings, each by what it is', async () => {
    const { id, rooms } = await house(1, 2);
    const [queen, family] = rooms as [string, string];
    await booked(id, 90, 91);
    await booked(family, 91, 92);
    const res = await request(app)
      .get(api(orgA, '/bookings/stay-nights'))
      .query({ from: ahead(90), to: ahead(92) })
      .set('cookie', staff.cookie);
    expect(res.status).toBe(200);
    const { accommodation } = stayNightsResponseSchema.parse(res.body);
    const nights = (serviceId: string) => {
      const row = accommodation.find((r) => r.serviceId === serviceId)!;
      return [row.isHouse, row.houseId, row.nights.map((n) => [n.free, n.booked])];
    };
    expect(nights(id)).toEqual([
      true,
      null,
      [
        [0, 1],
        [0, 0],
        [1, 0],
      ],
    ]);
    expect(nights(queen)).toEqual([
      false,
      id,
      [
        [0, 1],
        [1, 0],
        [1, 0],
      ],
    ]);
    expect(nights(family)).toEqual([
      false,
      id,
      [
        [0, 2],
        [1, 1],
        [2, 0],
      ],
    ]);
  });
});
