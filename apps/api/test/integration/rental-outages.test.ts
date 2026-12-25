import { randomUUID } from 'node:crypto';
import { createCredentialUser } from '@agova/auth';
import {
  bookingResponseSchema,
  errorResponseSchema,
  rentalAvailabilityResponseSchema,
  rentalDaysResponseSchema,
  rentalOutageClashResponseSchema,
  rentalOutageResponseSchema,
  rentalOutagesResponseSchema,
  serviceResponseSchema,
  SERVICES_PER_ORGANIZATION_MAX,
} from '@agova/validation';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  OUTAGE_BUSY,
  OUTAGE_DAY_PASSED,
  OUTAGE_KEY_USED,
  OUTAGE_NOT_FOUND,
  OUTAGE_TOO_FAR_AHEAD,
  tooManyOutMessage,
} from '../../src/bookings/rental-outages';
import { RENTAL_ARCHIVED, rentalFreeMessage } from '../../src/bookings/rentals';
import { NOT_A_RENTAL, unitsHeldMessage } from '../../src/catalog/rentals';
import { createOrganization } from '../../src/organizations/service';
import { buildTestApp, nextClientIp, WEB_ORIGIN } from '../helpers';
import { integrationDb } from './db';

// Rental items out of use (ADR-0021 decisions 13-19) against real PostgreSQL: who may, what is
// refused, room made by moving later bookings, both ways of racing a booking, and tenant
// isolation. Guests are in guest-rentals.test.ts, late deposits in rental-bookings.test.ts.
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

beforeAll(async () => {
  [owner, staff, ownerB] = (await Promise.all(['owner', 'staff', 'ownerb'].map(person))) as [
    Person,
    Person,
    Person,
  ];
  orgA = (
    await createOrganization(db, {
      name: `Rental outages ${tag}`,
      timezone: 'Asia/Manila',
      currency: 'PHP',
      slug: `ro-${short}`,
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
    data: { serviceLimit: SERVICES_PER_ORGANIZATION_MAX },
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
  method: 'post' | 'patch' | 'delete',
  who: Person,
  org: string,
  path: string,
  body = {},
) {
  return request(app)
    [method](api(org, path))
    .set('origin', WEB_ORIGIN)
    .set('cookie', who.cookie)
    .send(body);
}

function get(who: Person, org: string, path: string) {
  return request(app).get(api(org, path)).set('origin', WEB_ORIGIN).set('cookie', who.cookie);
}

const errorOf = (res: request.Response) => errorResponseSchema.parse(res.body).error;

/** A local date in Asia/Manila (UTC+8, no daylight saving) `days` from today. */
function ahead(days: number): string {
  return new Date(Date.now() + 8 * 3600000 + days * 86400000).toISOString().slice(0, 10);
}

/** A scooter rental: by the day (and by the hour with `hourly`), open 07:00-19:00. */
async function rental(extra: object = {}): Promise<string> {
  const res = await send('post', owner, orgA, '/services/rentals', {
    name: `Scooter ${randomUUID().slice(0, 8)}`,
    itemCount: 3,
    guestsPerUnit: 2,
    dailyPrice: 50000,
    minDays: 1,
    hourlyPrice: 20000,
    minHours: 2,
    opensAtMinute: 7 * 60,
    closesAtMinute: 19 * 60,
    place: 'Front desk',
    heldAtPickup: 'An ID per scooter',
    ...extra,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return serviceResponseSchema.parse(res.body).service.id;
}

const bookingBody = (serviceId: string, extra: object = {}) => ({
  idempotencyKey: randomUUID(),
  serviceId,
  date: ahead(10),
  startTime: '09:00',
  unit: 'DAY',
  length: 2,
  count: 1,
  guests: 2,
  source: 'WALK_IN',
  guest: { name: 'Ben Ocampo', phone: '+639185550142' },
  notes: 'Wants the blue scooters if free.',
  ...extra,
});

function book(serviceId: string, extra: object = {}, who: Person = owner, org = orgA) {
  return send('post', who, org, '/bookings/rentals', bookingBody(serviceId, extra));
}

async function booked(serviceId: string, extra: object = {}) {
  const res = await book(serviceId, extra);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return bookingResponseSchema.parse(res.body).booking;
}

const outageBody = (extra: object = {}) => ({
  idempotencyKey: randomUUID(),
  count: 1,
  startDate: null,
  lastDate: null,
  ...extra,
});

function takeOut(serviceId: string, extra: object = {}, who: Person = staff, org = orgA) {
  return send('post', who, org, `/services/${serviceId}/outages`, outageBody(extra));
}

async function takenOut(serviceId: string, extra: object = {}) {
  const res = await takeOut(serviceId, extra);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return rentalOutageResponseSchema.parse(res.body).outage;
}

const putBack = (serviceId: string, outageId: string, who: Person = staff, org = orgA) =>
  send('delete', who, org, `/services/${serviceId}/outages/${outageId}`);

async function listed(serviceId: string) {
  const res = await get(staff, orgA, `/services/${serviceId}/outages`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return rentalOutagesResponseSchema.parse(res.body).outages;
}

const clashOf = (res: request.Response) => {
  expect(res.status, JSON.stringify(res.body)).toBe(409);
  return rentalOutageClashResponseSchema.parse(res.body).clash;
};

async function freeOn(serviceId: string, date: string): Promise<number> {
  const res = await get(staff, orgA, `/services/${serviceId}/rental-availability`).query({
    date,
    startTime: '09:00',
    unit: 'DAY',
    length: '1',
  });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return rentalAvailabilityResponseSchema.parse(res.body).availability.free;
}

describe('taking items out of use', () => {
  it('lets staff take one out until further notice: it cannot be booked', async () => {
    const id = await rental({ itemCount: 2 });
    const outage = await takenOut(id, { note: ' Flat tyre ' });
    expect(outage).toMatchObject({
      serviceId: id,
      count: 1,
      state: 'NOW',
      endsAt: null,
      startDate: ahead(0),
      lastDate: null,
      note: 'Flat tyre',
    });
    expect(await listed(id)).toEqual([outage]);
    expect(await freeOn(id, ahead(300))).toBe(1);
    const both = await book(id, { count: 2, date: ahead(300) });
    expect(both.status).toBe(409);
    expect(errorOf(both).message).toBe(rentalFreeMessage(1, 2));
    await booked(id, { date: ahead(300) });
  });

  it('is out for whole local days, and free from the start of the next', async () => {
    const id = await rental({ itemCount: 1, opensAtMinute: 0, closesAtMinute: 1440 });
    const outage = await takenOut(id, { startDate: ahead(20), lastDate: ahead(21) });
    expect(outage).toMatchObject({
      state: 'PLANNED',
      startDate: ahead(20),
      lastDate: ahead(21),
      startsAt: `${ahead(19)}T16:00:00.000Z`,
      endsAt: `${ahead(21)}T16:00:00.000Z`,
    });
    const hours = { unit: 'HOUR', length: 2 };
    expect((await book(id, { ...hours, date: ahead(19), startTime: '22:00' })).status).toBe(201);
    expect((await book(id, { ...hours, date: ahead(20), startTime: '00:00' })).status).toBe(409);
    expect((await book(id, { ...hours, date: ahead(21), startTime: '22:00' })).status).toBe(409);
    expect((await book(id, { ...hours, date: ahead(22), startTime: '00:00' })).status).toBe(201);
  });

  it('refuses more than there are, days gone by or too far off, a tour and an archived rental', async () => {
    const id = await rental({ itemCount: 2 });
    const cases: [object, string][] = [
      [{ count: 3 }, tooManyOutMessage(2)],
      [{ startDate: ahead(-1) }, OUTAGE_DAY_PASSED],
      [{ lastDate: ahead(-1) }, OUTAGE_DAY_PASSED],
      [{ startDate: '2099-01-01' }, OUTAGE_TOO_FAR_AHEAD],
      [{ lastDate: '2099-01-01' }, OUTAGE_TOO_FAR_AHEAD],
    ];
    for (const [extra, message] of cases) {
      const res = await takeOut(id, extra);
      expect(res.status, JSON.stringify(extra)).toBe(400);
      expect(errorOf(res).message).toBe(message);
    }
    expect((await takeOut(id, { count: 0 })).status).toBe(400);
    expect(await listed(id)).toEqual([]);

    const tour = await db.service.create({
      data: {
        organizationId: orgA,
        name: `Tour ${short}`,
        durationMinutes: 480,
        defaultCapacity: 10,
        adultPrice: 150000,
      },
    });
    expect(errorOf(await takeOut(tour.id)).message).toBe(NOT_A_RENTAL);
    await send('post', owner, orgA, `/services/${id}/archive`);
    expect(errorOf(await takeOut(id)).message).toBe(RENTAL_ARCHIVED);
  });

  it('takes items out once for a request sent twice', async () => {
    const id = await rental();
    const sent = outageBody({ note: 'Brakes', lastDate: ahead(5) });
    const post = (body: object) => send('post', staff, orgA, `/services/${id}/outages`, body);
    const both = await Promise.all([post(sent), post(sent)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 201]);
    expect(both[0].body).toEqual(both[1].body);
    expect(await listed(id)).toHaveLength(1);
    const other = await post({ ...sent, count: 2 });
    expect(other.status).toBe(409);
    expect(errorOf(other).message).toBe(OUTAGE_KEY_USED);
    // The key of another rental's outage.
    const elsewhere = await send('post', staff, orgA, `/services/${await rental()}/outages`, sent);
    expect(elsewhere.status).toBe(409);
    expect(errorOf(elsewhere).message).toBe(OUTAGE_KEY_USED);
  });
});

describe('bookings in the way (decision 14)', () => {
  it('refuses, names them, says what would work, and changes nothing', async () => {
    const id = await rental({ itemCount: 6 });
    // The board OutOfUseClash: Ben has 3 for 2 days, Carla 1 from the next day, 1 is out.
    await takenOut(id, { lastDate: ahead(12) });
    const ben = await booked(id, { count: 3, guests: 3, date: ahead(11), length: 2 });
    const carla = await booked(id, {
      date: ahead(12),
      startTime: '10:00',
      length: 1,
      guest: { name: 'Carla Uy', phone: '+639185550143' },
    });
    const later = await booked(id, { count: 2, date: ahead(30), length: 1 });
    const holds = await db.rentalHold.count({ where: { serviceId: id } });

    const res = await takeOut(id, { count: 2, lastDate: ahead(14) });
    expect(clashOf(res)).toEqual({
      localDate: ahead(12),
      localTime: '10:00',
      free: 1,
      most: 1,
      lastDate: ahead(11),
      bookingCount: 2,
      bookings: [
        {
          id: ben.id,
          guestName: 'Ben Ocampo',
          status: 'CONFIRMED',
          count: 3,
          localDate: ahead(11),
          localTime: '09:00',
          returnDate: ahead(13),
          returnTime: '09:00',
        },
        expect.objectContaining({ id: carla.id, guestName: 'Carla Uy', count: 1 }),
      ],
    });
    expect(JSON.stringify(res.body)).not.toContain(later.id);
    expect(JSON.stringify(res.body)).not.toContain('+63');
    expect(await listed(id)).toHaveLength(1);
    expect(await db.rentalHold.count({ where: { serviceId: id } })).toBe(holds);

    // Both ways out it offers work: ending earlier, or taking fewer.
    const earlier = await takenOut(id, { count: 2, lastDate: ahead(11) });
    await putBack(id, earlier.id);
    await takenOut(id, { count: 1, lastDate: ahead(14) });
  });

  it('offers no earlier day when the first day is already too full', async () => {
    const id = await rental({ itemCount: 1 });
    await booked(id, { date: ahead(10), length: 1 });
    const clash = clashOf(await takeOut(id, { startDate: ahead(10) }));
    expect(clash).toMatchObject({ free: 0, most: 0, lastDate: null, bookingCount: 1 });
  });

  it('counts items already out, with no booking to name', async () => {
    const id = await rental({ itemCount: 1 });
    await takenOut(id);
    expect(clashOf(await takeOut(id))).toMatchObject({ free: 0, most: 0, bookings: [] });
  });
});

describe('making room (hidden units)', () => {
  it('moves later bookings when one is free at every moment but no unit is throughout', async () => {
    const id = await rental({ itemCount: 2 });
    // Unit 1 is held first, then unit 2 alone: nobody has both at once.
    const filler = await booked(id, { date: ahead(20), length: 2 });
    const second = await booked(id, { date: ahead(21), length: 2 });
    await send('post', staff, orgA, `/bookings/${filler.id}/cancel`, { reason: 'Changed plans' });
    const first = await booked(id, { date: ahead(19), length: 1 });
    const unitOf = async (bookingId: string) =>
      (await db.rentalHold.findFirstOrThrow({ where: { bookingId } })).unitId;
    expect(await unitOf(first.id)).not.toBe(await unitOf(second.id));

    await takenOut(id);
    expect(await unitOf(first.id)).toBe(await unitOf(second.id));
    // Both keep their dates; nothing else is free.
    for (const b of [first, second]) {
      const res = await get(staff, orgA, `/bookings/${b.id}`);
      expect(bookingResponseSchema.parse(res.body).booking).toMatchObject({
        status: 'CONFIRMED',
        rental: { startsAt: b.rental?.startsAt, endsAt: b.rental?.endsAt, count: 1 },
      });
    }
    expect((await book(id, { date: ahead(21), length: 1 })).status).toBe(409);
  });

  it('asks to try again, without waiting, while a booking to move is being changed', async () => {
    const id = await rental({ itemCount: 2 });
    const filler = await booked(id, { date: ahead(20), length: 2 });
    const second = await booked(id, { date: ahead(21), length: 2 });
    await send('post', staff, orgA, `/bookings/${filler.id}/cancel`, { reason: 'Changed plans' });
    const first = await booked(id, { date: ahead(19), length: 1 });
    let release = () => {};
    const released = new Promise<void>((resolve) => (release = resolve));
    let isLocked = () => {};
    const locked = new Promise<void>((resolve) => (isLocked = resolve));
    const other = db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM booking
        WHERE id = ANY(${[first.id, second.id]}::uuid[]) FOR UPDATE`;
      isLocked();
      await released;
    });
    await locked;
    const res = await takeOut(id);
    release();
    await other;
    expect(res.status).toBe(409);
    expect(errorOf(res).message).toBe(OUTAGE_BUSY);
    expect(await listed(id)).toEqual([]);
    await takenOut(id);
  });
});

describe('racing', () => {
  it('gives the last item to a booking or to an outage, never both', async () => {
    for (let round = 0; round < 5; round++) {
      const id = await rental({ itemCount: 1 });
      const [b, o] = await Promise.all([book(id, { date: ahead(30) }), takeOut(id)]);
      expect([b.status, o.status].sort()).toEqual([201, 409]);
      expect(await db.rentalHold.count({ where: { serviceId: id } })).toBe(1);
    }
  });

  it('takes the last item out once for several at once', async () => {
    const id = await rental({ itemCount: 1 });
    const results = await Promise.all(Array.from({ length: 4 }, () => takeOut(id)));
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409, 409]);
  });
});

describe('back in use', () => {
  it('is bookable at once, and the past keeps what happened', async () => {
    const id = await rental({ itemCount: 1 });
    const outage = await takenOut(id);
    expect((await book(id)).status).toBe(409);
    expect((await putBack(id, outage.id)).status).toBe(204);
    expect(await listed(id)).toEqual([]);
    expect((await book(id)).status).toBe(201);
    const row = await db.rentalOutage.findUniqueOrThrow({ where: { id: outage.id } });
    expect(row.endsAt).not.toBeNull();
    // Again: already back.
    expect((await putBack(id, outage.id)).status).toBe(204);
  });

  it('removes a planned one', async () => {
    const id = await rental({ itemCount: 1 });
    const outage = await takenOut(id, { startDate: ahead(5), lastDate: ahead(15) });
    expect((await putBack(id, outage.id)).status).toBe(204);
    expect(await db.rentalOutage.count({ where: { id: outage.id } })).toBe(0);
    expect(await db.rentalHold.count({ where: { serviceId: id } })).toBe(0);
    const again = await putBack(id, outage.id);
    expect(again.status).toBe(404);
    expect(errorOf(again).message).toBe(OUTAGE_NOT_FOUND);
  });
});

describe('the counts', () => {
  it('keeps "how many you have" at or above the items out until further notice', async () => {
    const id = await rental({ itemCount: 3 });
    await takenOut(id, { count: 2 });
    const patch = (itemCount: number) =>
      send('patch', owner, orgA, `/services/${id}/rental`, { itemCount });
    const res = await patch(1);
    expect(res.status).toBe(409);
    expect(errorOf(res).message).toBe(unitsHeldMessage(2, 1, true));
    expect((await patch(2)).status).toBe(200);
  });

  it('tells items out of use from items out with guests, day by day', async () => {
    const id = await rental({ itemCount: 6 });
    await booked(id, { count: 3, guests: 3, date: ahead(41), length: 1 });
    const outage = await takenOut(id, {
      startDate: ahead(41),
      lastDate: ahead(42),
      note: 'Yearly service',
    });
    const res = await get(staff, orgA, '/bookings/rental-days').query({
      from: ahead(40),
      to: ahead(43),
      serviceId: id,
    });
    const [scooter] = rentalDaysResponseSchema.parse(res.body).rentals;
    expect(scooter?.itemCount).toBe(6);
    expect(scooter?.days).toEqual([
      { date: ahead(40), free: 6, out: 0, outOfUse: 0, closed: false },
      { date: ahead(41), free: 2, out: 3, outOfUse: 1, closed: false },
      { date: ahead(42), free: 2, out: 3, outOfUse: 1, closed: false },
      { date: ahead(43), free: 6, out: 0, outOfUse: 0, closed: false },
    ]);
    expect(scooter?.outages).toEqual([outage]);
  });
});

describe('who may, and tenant isolation', () => {
  it('needs a session and a membership', async () => {
    const id = await rental();
    const path = api(orgA, `/services/${id}/outages`);
    expect((await request(app).get(path)).status).toBe(401);
    const anonymous = await request(app).post(path).set('origin', WEB_ORIGIN).send(outageBody());
    expect(anonymous.status).toBe(401);
    expect((await get(ownerB, orgA, `/services/${id}/outages`)).status).toBe(404);
    expect((await takeOut(id, {}, ownerB, orgA)).status).toBe(404);
  });

  it("never reads, takes out or puts back another organization's items", async () => {
    const id = await rental();
    const outage = await takenOut(id);
    expect((await get(ownerB, orgB, `/services/${id}/outages`)).status).toBe(404);
    expect((await takeOut(id, {}, ownerB, orgB)).status).toBe(404);
    expect((await putBack(id, outage.id, ownerB, orgB)).status).toBe(404);
    expect((await putBack(id, outage.id, ownerB, orgA)).status).toBe(404);
    // Through another rental of the same business.
    expect((await putBack(await rental(), outage.id)).status).toBe(404);
    expect(await listed(id)).toEqual([outage]);
  });
});
