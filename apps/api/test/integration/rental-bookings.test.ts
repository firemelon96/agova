import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import { createMemorySender } from '@agova/notifications';
import type { PaymentGatewayClient } from '@agova/payments';
import { createCredentialUser } from '@agova/auth';
import {
  bookingLookupResponseSchema,
  bookingResponseSchema,
  bookingsResponseSchema,
  errorResponseSchema,
  guestBookingResponseSchema,
  rentalAvailabilityResponseSchema,
  rentalDaysResponseSchema,
  serviceResponseSchema,
  SERVICES_PER_ORGANIZATION_MAX,
} from '@agova/validation';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  RENTAL_ARCHIVED,
  RENTAL_DATE_CLOSED,
  RENTAL_PICKUP_PASSED,
  isOverlapViolation,
  rentalFreeMessage,
} from '../../src/bookings/rentals';
import { NOT_A_RENTAL, unitsHeldMessage } from '../../src/catalog/rentals';
import { createLogger } from '../../src/logger';
import { sweepHolds } from '../../src/payments/holds';
import { applyPaidCheckout } from '../../src/payments/settle';
import { bookingLinkKey } from '../../src/public/bookings';
import { createBookingNotifier } from '../../src/public/notify';
import { createOrganization } from '../../src/organizations/service';
import { buildTestApp, nextClientIp, WEB_ORIGIN } from '../helpers';
import { integrationDb } from './db';

// Staff booking rentals (ADR-0021, task 6) against real PostgreSQL: allocation of hidden units
// under the rental's lock, its refusals, idempotency, concurrent bookings of the last item,
// cancelling, and tenant isolation.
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
      name: `Rental bookings ${tag}`,
      timezone: 'Asia/Manila',
      currency: 'PHP',
      slug: `rb-${short}`,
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
  await db.payment.deleteMany({ where: { organizationId: { in: orgIds } } });
  await db.booking.deleteMany({ where: { organizationId: { in: orgIds } } });
  await db.rentalOutage.deleteMany({ where: { organizationId: { in: orgIds } } });
  await db.organization.deleteMany({ where: { id: { in: orgIds } } });
  await db.user.deleteMany({ where: { email: { in: userEmails } } });
  await db.$disconnect();
});

const api = (org: string, path: string) => `/api/v1/organizations/${org}${path}`;

function send(method: 'post' | 'patch' | 'put', who: Person, org: string, path: string, body = {}) {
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

const holdsOf = (bookingId: string) => db.rentalHold.count({ where: { bookingId } });

async function availability(serviceId: string, query: Record<string, string>) {
  const res = await get(owner, orgA, `/services/${serviceId}/rental-availability`).query(query);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return rentalAvailabilityResponseSchema.parse(res.body).availability;
}

describe('booking a rental', () => {
  it('books items for days: confirmed, priced, no deposit, its units held', async () => {
    const id = await rental();
    const booking = await booked(id, { count: 2, guests: 3 });
    expect(booking).toMatchObject({
      status: 'CONFIRMED',
      departure: null,
      depositAmount: null,
      adults: 3,
      isPrivate: false,
      source: 'WALK_IN',
      notes: 'Wants the blue scooters if free.',
      rental: {
        serviceId: id,
        localDate: ahead(10),
        localTime: '09:00',
        returnDate: ahead(12),
        returnTime: '09:00',
        unit: 'DAY',
        length: 2,
        count: 2,
        place: 'Front desk',
        heldAtPickup: 'An ID per scooter',
      },
      price: {
        lines: [{ kind: 'RENTAL', label: '2 items × 2 days', quantity: 4, amount: 200000 }],
        priceAmount: 200000,
        totalAmount: 200000,
      },
    });
    expect(booking.rental?.startsAt).toBe(new Date(`${ahead(10)}T01:00:00.000Z`).toISOString());
    expect(await holdsOf(booking.id)).toBe(2);
    // The lowest-numbered units.
    const units = await db.rentalHold.findMany({
      where: { bookingId: booking.id },
      select: { unit: { select: { number: true } } },
    });
    expect(units.map((u) => u.unit.number).sort()).toEqual([1, 2]);

    const read = await get(staff, orgA, `/bookings/${booking.id}`);
    expect(read.status).toBe(200);
    expect(bookingResponseSchema.parse(read.body).booking.rental?.count).toBe(2);
  });

  it('books by the hour within opening hours, and staff may book', async () => {
    const id = await rental();
    const res = await book(id, { unit: 'HOUR', length: 3, startTime: '13:30' }, staff);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(bookingResponseSchema.parse(res.body).booking.rental).toMatchObject({
      returnDate: ahead(10),
      returnTime: '16:30',
      length: 3,
    });
  });

  it('refuses what the rental does not allow', async () => {
    const id = await rental({ hourlyPrice: null, minHours: null });
    const cases: [object, string][] = [
      [{ unit: 'HOUR', length: 2 }, 'This rental is not rented by the hour.'],
      [{ startTime: '06:30' }, 'Pick-up is while the rental is open, 07:00 to 19:00.'],
      [{ startTime: '09:15' }, 'Pick-up is on the hour or the half hour.'],
      [{ count: 4, guests: 4 }, 'This rental has 3 items.'],
      [{ count: 1, guests: 3 }, '1 item take at most 2 guests.'],
    ];
    for (const [extra, message] of cases) {
      const res = await book(id, extra);
      expect(res.status, JSON.stringify(extra)).toBe(400);
      expect(errorOf(res).message).toBe(message);
    }
    const tooLong = await book(id, { unit: 'HOUR', length: 25 });
    expect(tooLong.status).toBe(400);
  });

  it('refuses a pick-up in the past, a tour, and an archived rental', async () => {
    const id = await rental();
    const past = await book(id, { date: ahead(-1) });
    expect(past.status).toBe(409);
    expect(errorOf(past).message).toBe(RENTAL_PICKUP_PASSED);

    const tour = await db.service.create({
      data: {
        organizationId: orgA,
        name: `Tour ${short}`,
        durationMinutes: 480,
        defaultCapacity: 10,
        adultPrice: 150000,
      },
    });
    const onTour = await book(tour.id);
    expect(onTour.status).toBe(400);
    expect(errorOf(onTour).message).toBe(NOT_A_RENTAL);

    await send('post', owner, orgA, `/services/${id}/archive`);
    const archived = await book(id);
    expect(archived.status).toBe(409);
    expect(errorOf(archived).message).toBe(RENTAL_ARCHIVED);
  });

  it('refuses a pick-up on a closed date, but may return on one (owner decision 2026-12-23)', async () => {
    const id = await rental();
    const closed = await send('put', owner, orgA, `/services/${id}/closed-dates/${ahead(20)}`, {
      note: 'Holiday',
    });
    expect(closed.status, JSON.stringify(closed.body)).toBeLessThan(300);
    const on = await book(id, { date: ahead(20) });
    expect(on.status).toBe(409);
    expect(errorOf(on).message).toBe(RENTAL_DATE_CLOSED);
    // Picked up the day before for 2 days: across the closed date, back the day after.
    const across = await book(id, { date: ahead(19), length: 2 });
    expect(across.status, JSON.stringify(across.body)).toBe(201);
    const endsOn = await book(id, { date: ahead(18), length: 2 });
    expect(endsOn.status, JSON.stringify(endsOn.body)).toBe(201);
  });
});

describe('allocation', () => {
  it('refuses more items than are free for the whole time, saying how many are', async () => {
    const id = await rental();
    await booked(id, { count: 2, guests: 2 });
    const res = await book(id, { count: 2, guests: 2, date: ahead(11), length: 1 });
    expect(res.status).toBe(409);
    expect(errorOf(res).message).toBe(rentalFreeMessage(1, 2));
    const none = await book(id, { count: 1, date: ahead(11), length: 1 });
    expect(none.status).toBe(201);
    const full = await book(id, { count: 1, date: ahead(11), length: 1, startTime: '12:00' });
    expect(errorOf(full).message).toBe(rentalFreeMessage(0, 1));
  });

  it('lets an item go out again the moment it is due back', async () => {
    const id = await rental({ itemCount: 1 });
    await booked(id, { unit: 'HOUR', length: 2, startTime: '09:00' });
    const next = await book(id, { unit: 'HOUR', length: 2, startTime: '11:00' });
    expect(next.status, JSON.stringify(next.body)).toBe(201);
    const overlapping = await book(id, { unit: 'HOUR', length: 2, startTime: '10:00' });
    expect(overlapping.status).toBe(409);
  });

  it('books the last item once when two staff book it at the same moment', async () => {
    const id = await rental({ itemCount: 1 });
    const results = await Promise.all(
      Array.from({ length: 4 }, () => book(id, { date: ahead(30), length: 1 })),
    );
    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual([201, 409, 409, 409]);
    const holds = await db.rentalHold.count({ where: { serviceId: id } });
    expect(holds).toBe(1);
  });

  it('says how many are free for the whole time and on each day', async () => {
    const id = await rental();
    await booked(id, { date: ahead(40), length: 1, count: 1 });
    const free = await availability(id, {
      date: ahead(39),
      startTime: '09:00',
      unit: 'DAY',
      length: '2',
    });
    expect(free).toMatchObject({
      itemCount: 3,
      free: 2,
      returnDate: ahead(41),
      returnTime: '09:00',
      days: [
        { date: ahead(39), free: 3 },
        { date: ahead(40), free: 2 },
        // The last day up to 09:00, while the booking from day 40 is still out.
        { date: ahead(41), free: 2 },
      ],
    });
  });
});

describe('a rental booking after it is made', () => {
  it('returns the same booking for the same key, and refuses the key for another', async () => {
    const id = await rental();
    const body = bookingBody(id);
    const first = await send('post', owner, orgA, '/bookings/rentals', body);
    expect(first.status).toBe(201);
    const again = await send('post', owner, orgA, '/bookings/rentals', body);
    expect(again.status).toBe(200);
    const made = bookingResponseSchema.parse(first.body).booking;
    expect(bookingResponseSchema.parse(again.body).booking.id).toBe(made.id);
    expect(await holdsOf(made.id)).toBe(1);
    const other = await send('post', owner, orgA, '/bookings/rentals', { ...body, count: 2 });
    expect(other.status).toBe(409);
  });

  it('frees its units when cancelled', async () => {
    const id = await rental({ itemCount: 1 });
    const booking = await booked(id, { date: ahead(50), length: 1 });
    const cancelled = await send('post', owner, orgA, `/bookings/${booking.id}/cancel`, {
      reason: 'Guest changed plans',
    });
    expect(cancelled.status, JSON.stringify(cancelled.body)).toBe(200);
    expect(bookingResponseSchema.parse(cancelled.body).booking.status).toBe('CANCELLED');
    expect(await holdsOf(booking.id)).toBe(0);
    const again = await book(id, { date: ahead(50), length: 1 });
    expect(again.status).toBe(201);
  });

  it('edits the guest and notes, never places, and is not marked before pick-up', async () => {
    const id = await rental();
    const booking = await booked(id);
    const edited = await send('patch', owner, orgA, `/bookings/${booking.id}`, {
      guest: { name: 'Ben O.', phone: '+639185550142', email: null },
      sourceNote: '',
      notes: 'Two helmets.',
    });
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);
    expect(bookingResponseSchema.parse(edited.body).booking).toMatchObject({
      guest: { name: 'Ben O.' },
      notes: 'Two helmets.',
      rental: { count: 1 },
    });
    const place = await send('patch', owner, orgA, `/bookings/${booking.id}`, {
      guest: { name: 'Ben O.', phone: '+639185550142', email: null },
      sourceNote: '',
      notes: '',
      pickupPlace: 'Hotel',
    });
    expect(place.status).toBe(400);
    const marked = await send('post', owner, orgA, `/bookings/${booking.id}/status`, {
      status: 'COMPLETED',
    });
    expect(marked.status).toBe(409);
    expect(errorOf(marked).message).toBe('This rental has not been picked up yet.');
  });

  it('records a payment on a rental booking', async () => {
    const id = await rental();
    const booking = await booked(id);
    const paid = await send('post', staff, orgA, `/bookings/${booking.id}/payments`, {
      idempotencyKey: randomUUID(),
      amount: 30000,
      method: 'CASH',
    });
    expect(paid.status, JSON.stringify(paid.body)).toBe(201);
    expect(bookingResponseSchema.parse(paid.body).booking.payment.paidAmount).toBe(30000);
  });

  it('keeps "how many you have" at or above the items booked for rentals to come', async () => {
    const id = await rental();
    await booked(id, { count: 2, guests: 2, date: ahead(60), length: 1 });
    const res = await send('patch', owner, orgA, `/services/${id}/rental`, { itemCount: 1 });
    expect(res.status).toBe(409);
    expect(errorOf(res).message).toBe(unitsHeldMessage(2, 1));
  });
});

describe('rentals in the Bookings views (ADR-0021 task 8)', () => {
  const ids = (res: request.Response) =>
    bookingsResponseSchema.parse(res.body).bookings.map((b) => b.id);

  it('lists a rental that is out at some point in the dates, by pick-up', async () => {
    const id = await rental();
    // Out across the whole range, out on its first day, and back before it starts.
    const across = await booked(id, { date: ahead(70), length: 5 });
    const first = await booked(id, { date: ahead(72), length: 1 });
    const before = await booked(id, { date: ahead(68), length: 1 });
    const list = (query: Record<string, string>) =>
      get(owner, orgA, '/bookings').query({ from: ahead(72), to: ahead(73), ...query });
    const res = await list({ serviceId: id });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(ids(res)).toEqual([across.id, first.id]);
    expect(ids(res)).not.toContain(before.id);
    const one = bookingsResponseSchema.parse(res.body).bookings[0];
    expect(one).toMatchObject({ departure: null, rental: { serviceId: id, count: 1 } });
    // The type tab, the search and pages.
    expect(ids(await list({ kind: 'RENTAL', serviceId: id }))).toEqual([across.id, first.id]);
    expect(ids(await list({ kind: 'TOUR', serviceId: id }))).toEqual([]);
    expect(ids(await list({ serviceId: id, q: first.reference }))).toEqual([first.id]);
    const page2 = await list({ serviceId: id, page: '2', pageSize: '1' });
    expect(ids(page2)).toEqual([first.id]);
    expect(bookingsResponseSchema.parse(page2.body).total).toBe(2);
    // Out on its return day until 09:00.
    const back = await list({ serviceId: id, from: ahead(69), to: ahead(69) });
    expect(ids(back)).toEqual([before.id]);
  });

  it('gives each day free items at its busiest moment, items out, and closed dates', async () => {
    const id = await rental({ name: `Kayak ${short}` });
    const day = ahead(80);
    // 09:00-11:00 two items, 13:00-15:00 one: the busiest moment holds two.
    await booked(id, { date: day, unit: 'HOUR', length: 2, startTime: '09:00', count: 2 });
    await booked(id, { date: day, unit: 'HOUR', length: 2, startTime: '13:00', count: 1 });
    await booked(id, { date: ahead(81), length: 1, startTime: '09:00', count: 3, guests: 3 });
    await send('put', owner, orgA, `/services/${id}/closed-dates/${ahead(83)}`, {
      note: 'Holiday',
    });
    const res = await get(owner, orgA, '/bookings/rental-days').query({
      from: day,
      to: ahead(83),
      serviceId: id,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const [kayak, ...rest] = rentalDaysResponseSchema.parse(res.body).rentals;
    expect(rest).toEqual([]);
    expect(kayak).toMatchObject({ serviceId: id, itemCount: 3, guestsPerUnit: 2 });
    expect(kayak?.days).toEqual([
      // The 13:00 item takes the lowest-numbered unit back from 11:00: two items went out.
      { date: day, free: 1, out: 2, outOfUse: 0, closed: false },
      { date: ahead(81), free: 0, out: 3, outOfUse: 0, closed: false },
      // Back at 09:00: none free until then.
      { date: ahead(82), free: 0, out: 3, outOfUse: 0, closed: false },
      { date: ahead(83), free: 3, out: 0, outOfUse: 0, closed: true },
    ]);
  });

  it('leaves archived rentals and tours out of the rental days, and checks its dates', async () => {
    const id = await rental();
    await send('post', owner, orgA, `/services/${id}/archive`);
    const res = await get(owner, orgA, '/bookings/rental-days').query({
      from: ahead(1),
      to: ahead(2),
    });
    expect(res.status).toBe(200);
    const rentals = rentalDaysResponseSchema.parse(res.body).rentals;
    expect(rentals.map((r) => r.serviceId)).not.toContain(id);
    expect(rentals.every((r) => r.days.length === 2)).toBe(true);
    const archived = await get(owner, orgA, '/bookings/rental-days').query({
      from: ahead(1),
      to: ahead(2),
      serviceId: id,
    });
    expect(rentalDaysResponseSchema.parse(archived.body).rentals).toEqual([]);
    const wide = await get(owner, orgA, '/bookings/rental-days').query({
      from: ahead(1),
      to: ahead(200),
    });
    expect(wide.status).toBe(400);
    const backwards = await get(owner, orgA, '/bookings/rental-days').query({
      from: ahead(2),
      to: ahead(1),
    });
    expect(backwards.status).toBe(400);
  });
});

describe('tenant isolation', () => {
  it("never books, reads or changes another organization's rental bookings", async () => {
    const id = await rental();
    const booking = await booked(id);
    const viaB = await book(id, {}, ownerB, orgB);
    expect(viaB.status).toBe(404);
    const intoA = await book(id, {}, ownerB, orgA);
    expect(intoA.status).toBe(404);
    expect((await get(ownerB, orgB, `/bookings/${booking.id}`)).status).toBe(404);
    const cancel = await send('post', ownerB, orgB, `/bookings/${booking.id}/cancel`, {
      reason: 'Not mine',
    });
    expect(cancel.status).toBe(404);
    const free = await get(ownerB, orgB, `/services/${id}/rental-availability`).query({
      date: ahead(10),
      startTime: '09:00',
      unit: 'DAY',
      length: '1',
    });
    expect(free.status).toBe(404);
    const days = await get(ownerB, orgB, '/bookings/rental-days').query({
      from: ahead(10),
      to: ahead(11),
      serviceId: id,
    });
    expect(days.status).toBe(200);
    expect(rentalDaysResponseSchema.parse(days.body).rentals).toEqual([]);
    const listB = await get(ownerB, orgB, '/bookings').query({ from: ahead(9), to: ahead(12) });
    expect(bookingsResponseSchema.parse(listB.body).bookings.map((b) => b.id)).not.toContain(
      booking.id,
    );
    expect(await holdsOf(booking.id)).toBe(1);
  });
});

describe('holds that end and late deposits (ready for guests booking rentals)', () => {
  // Staff bookings are confirmed at once; a pending rental booking comes when guests book
  // rentals online. Made pending here, so the sweep and settle branches are tested now.
  async function pendingWithAttempt(serviceId: string, date: string) {
    // Guests book published rentals only.
    await db.service.update({ where: { id: serviceId }, data: { status: 'PUBLISHED' } });
    const booking = await booked(serviceId, { date, length: 1 });
    await db.booking.update({
      where: { id: booking.id },
      data: { status: 'PENDING', holdExpiresAt: new Date(Date.now() - 1000), depositAmount: 15000 },
    });
    const checkoutId = `cs_${randomUUID()}`;
    await db.payment.create({
      data: {
        organizationId: orgA,
        bookingId: booking.id,
        idempotencyKey: randomUUID(),
        kind: 'PAYMENT',
        status: 'PENDING',
        provider: 'PAYMONGO',
        providerReference: checkoutId,
        amount: 15000,
        currency: 'PHP',
        checkoutUrl: 'https://checkout.example.test/x',
        expiresAt: new Date(Date.now() - 1000),
      },
    });
    return { booking, checkoutId };
  }

  const deps = () => ({
    db,
    // No keys: holds are released without asking PayMongo.
    client: {} as PaymentGatewayClient,
    keysKey: null,
    liveKeysOnly: false,
    notifier: createBookingNotifier({
      db,
      sender: createMemorySender(),
      webOrigin: WEB_ORIGIN,
      linkKey: bookingLinkKey('rental-bookings-test-link-secret'),
    }),
    log: createLogger(
      { LOG_LEVEL: 'info' },
      new Writable({
        write(_chunk: Buffer, _encoding, callback) {
          callback();
        },
      }),
    ),
    organizationIds: [orgA],
  });

  it('expires a rental booking whose hold ended and frees its units', async () => {
    const id = await rental({ itemCount: 1 });
    const { booking } = await pendingWithAttempt(id, ahead(80));
    await sweepHolds(deps());
    const saved = await db.booking.findUniqueOrThrow({ where: { id: booking.id } });
    expect(saved.status).toBe('EXPIRED');
    expect(await holdsOf(booking.id)).toBe(0);
    expect((await book(id, { date: ahead(80), length: 1 })).status).toBe(201);
  });

  const payLate = (checkoutId: string) =>
    db.$transaction((tx) =>
      applyPaidCheckout(tx, orgA, {
        checkoutId,
        state: 'OTHER',
        payment: {
          id: `pay_${randomUUID()}`,
          amount: 15000,
          currency: 'PHP',
          paidAt: new Date(),
          method: 'GCASH',
        },
      }),
    );
  const statusOf = async (id: string) =>
    (await db.booking.findUniqueOrThrow({ where: { id } })).status;

  it('takes the items again for a deposit paid late, when they are still free', async () => {
    const id = await rental();
    const { booking, checkoutId } = await pendingWithAttempt(id, ahead(81));
    await sweepHolds(deps());
    expect((await payLate(checkoutId)).outcome).toBe('CONFIRMED_LATE');
    expect(await statusOf(booking.id)).toBe('CONFIRMED');
    expect(await holdsOf(booking.id)).toBe(1);
  });

  it('owes a late deposit back when the items were booked meanwhile', async () => {
    const id = await rental({ itemCount: 1 });
    const { booking, checkoutId } = await pendingWithAttempt(id, ahead(82));
    await sweepHolds(deps());
    await booked(id, { date: ahead(82), length: 1 });
    expect((await payLate(checkoutId)).outcome).toBe('REFUND_DUE');
    expect(await statusOf(booking.id)).toBe('EXPIRED');
    expect(await holdsOf(booking.id)).toBe(0);
  });

  it('owes a late deposit back when the items went out of use meanwhile', async () => {
    const id = await rental({ itemCount: 1 });
    const { booking, checkoutId } = await pendingWithAttempt(id, ahead(85));
    await sweepHolds(deps());
    const out = await send('post', staff, orgA, `/services/${id}/outages`, {
      idempotencyKey: randomUUID(),
      count: 1,
      startDate: null,
      lastDate: null,
    });
    expect(out.status, JSON.stringify(out.body)).toBe(201);
    expect((await payLate(checkoutId)).outcome).toBe('REFUND_DUE');
    expect(await statusOf(booking.id)).toBe('EXPIRED');
    expect(await holdsOf(booking.id)).toBe(0);
  });

  it('owes a late deposit back when the rental was archived meanwhile', async () => {
    const id = await rental();
    const { booking, checkoutId } = await pendingWithAttempt(id, ahead(84));
    await sweepHolds(deps());
    await db.service.update({ where: { id }, data: { status: 'ARCHIVED' } });
    expect((await payLate(checkoutId)).outcome).toBe('REFUND_DUE');
    expect(await statusOf(booking.id)).toBe('EXPIRED');
    expect(await holdsOf(booking.id)).toBe(0);
  });

  it('owes a late deposit back when the pick-up date was closed meanwhile', async () => {
    const id = await rental();
    const { booking, checkoutId } = await pendingWithAttempt(id, ahead(83));
    await sweepHolds(deps());
    await db.serviceClosedDate.create({
      data: { organizationId: orgA, serviceId: id, date: new Date(`${ahead(83)}T00:00:00Z`) },
    });
    expect((await payLate(checkoutId)).outcome).toBe('REFUND_DUE');
    expect(await statusOf(booking.id)).toBe('EXPIRED');
  });
});

describe('the database backstop', () => {
  it('reads an overlapping hold as "taken" (SQLSTATE 23P01)', async () => {
    const id = await rental({ itemCount: 2 });
    const first = await booked(id, { date: ahead(90), length: 1 });
    const second = await booked(id, { date: ahead(90), length: 1 });
    const unit = await db.rentalHold.findFirstOrThrow({
      where: { bookingId: first.id },
      select: { unitId: true },
    });
    // The second booking's hold moved onto the first one's unit, for the same period.
    const error = await db.$executeRaw`
        UPDATE rental_hold SET "unitId" = ${unit.unitId}::uuid
        WHERE "bookingId" = ${second.id}::uuid`.catch((err: unknown) => err);
    expect(isOverlapViolation(error), String(error)).toBe(true);
    expect(isOverlapViolation(new Error('something else'))).toBe(false);
  });
});

describe('the guest’s own page for a rental staff booked', () => {
  const lookup = (slug: string, body: object) =>
    request(app)
      .post(`/api/v1/public/organizations/${slug}/bookings/lookup`)
      .set('x-forwarded-for', nextClientIp())
      .set('origin', WEB_ORIGIN)
      .send(body);

  it('finds it by reference and phone, with its items, return and what is held', async () => {
    const id = await rental();
    const booking = await booked(id, { date: ahead(100), count: 2, guests: 3 });
    const found = await lookup(`rb-${short}`, {
      reference: booking.reference,
      contact: '+639185550142',
    });
    expect(found.status, JSON.stringify(found.body)).toBe(200);
    const { token } = bookingLookupResponseSchema.parse(found.body);
    const page = await request(app)
      .get(`/api/v1/public/organizations/rb-${short}/bookings/${booking.reference}`)
      .query({ t: token })
      .set('x-forwarded-for', nextClientIp());
    expect(page.status, JSON.stringify(page.body)).toBe(200);
    const view = guestBookingResponseSchema.parse(page.body).booking;
    expect(view).toMatchObject({
      serviceName: booking.rental!.serviceName,
      localDate: ahead(100),
      localTime: '09:00',
      adults: 3,
      rental: {
        count: 2,
        unit: 'DAY',
        length: 2,
        returnDate: ahead(102),
        returnTime: '09:00',
        place: 'Front desk',
        heldAtPickup: 'An ID per scooter',
      },
    });
    // Nothing of the staff's own: notes, source or the service's id.
    const raw = JSON.stringify(page.body);
    expect(raw).not.toContain('blue scooters');
    expect(raw).not.toContain('WALK_IN');
    expect(raw).not.toContain(id);
  });

  it('is not found with another phone', async () => {
    const booking = await booked(await rental(), { date: ahead(103) });
    const wrong = await lookup(`rb-${short}`, {
      reference: booking.reference,
      contact: '+639185550999',
    });
    expect(wrong.status).toBe(404);
  });

  it('is not found through another business', async () => {
    await db.organization.update({ where: { id: orgB }, data: { slug: `rbb-${short}` } });
    const booking = await booked(await rental(), { date: ahead(104) });
    const other = await lookup(`rbb-${short}`, {
      reference: booking.reference,
      contact: '+639185550142',
    });
    expect(other.status).toBe(404);
  });
});
