import { randomUUID } from 'node:crypto';
import { createCredentialUser } from '@agova/auth';
import { paymentKeysKey, sealSecret } from '@agova/payments';
import {
  PICK_DEPARTURE_MESSAGE,
  departureResponseSchema,
  errorResponseSchema,
  guestBookingResponseSchema,
} from '@agova/validation';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createBooking, type BookingOrganization } from '../../src/bookings/bookings';
import { PACKAGE_HELD_MESSAGE } from '../../src/bookings/package-window';
import { fromLocal, toLocal, weekdayOf } from '../../src/departures/local-time';
import {
  DATE_CLOSED_MESSAGE,
  NOT_A_START_MESSAGE,
  START_PASSED_MESSAGE,
} from '../../src/departures/open-dates';
import { createOrganization } from '../../src/organizations/service';
import { secretKeyContext } from '../../src/payments/gateway';
import { applyPaidCheckout } from '../../src/payments/settle';
import { buildTestApp, nextClientIp, TEST_PAYMENT_KEYS_SECRET, WEB_ORIGIN } from '../helpers';
import { integrationDb } from './db';

// Booking a tour's open date by its start (ADR-0015 decision 4) against real PostgreSQL: the
// departure is created by the first booking under the service lock, on dates the tour runs only.
//   Org A (Asia/Manila): owner, staff; connected PayMongo test account.   Org B: ownerB.
const db = integrationDb();
const { app, auth } = buildTestApp({ db });
const keysKey = paymentKeysKey(TEST_PAYMENT_KEYS_SECRET);
const tag = randomUUID();
const short = tag.slice(0, 8);
const DAY = 86400000;
const password = `Pw-${randomUUID()}`;
const userEmails: string[] = [];
const orgIds: string[] = [];
const TZ = 'Asia/Manila';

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
let org: BookingOrganization & { slug: string };
let orgB: BookingOrganization;

beforeAll(async () => {
  [owner, staff, ownerB] = (await Promise.all(['owner', 'staff', 'ownerb'].map(person))) as [
    Person,
    Person,
    Person,
  ];
  const slug = `od-${short}`;
  const { id } = await createOrganization(db, {
    name: `Open ${tag}`,
    timezone: TZ,
    currency: 'PHP',
    slug,
    ownerUserId: owner.id,
  });
  orgIds.push(id);
  org = { id, slug, timezone: TZ, currency: 'PHP' };
  const b = await createOrganization(db, {
    name: `B ${tag}`,
    timezone: 'UTC',
    ownerUserId: ownerB.id,
  });
  orgIds.push(b.id);
  orgB = { id: b.id, timezone: 'UTC', currency: 'PHP' };
  await db.membership.create({ data: { organizationId: id, userId: staff.id, role: 'STAFF' } });
  const secretKey = `sk_test_od${short}key`;
  await db.organizationGateway.create({
    data: {
      organizationId: id,
      provider: 'PAYMONGO',
      mode: 'TEST',
      publicKey: `pk_test_od${short}`,
      secretKeyCiphertext: sealSecret(keysKey, secretKey, secretKeyContext(id)),
      secretKeyLast4: secretKey.slice(-4),
      webhookId: `hook_od_${short}`,
      webhookSecretCiphertext: 'v1.unused',
    },
  });
});

afterAll(async () => {
  await db.payment.deleteMany({ where: { organizationId: { in: orgIds } } });
  await db.booking.deleteMany({ where: { organizationId: { in: orgIds } } });
  await db.organization.deleteMany({ where: { id: { in: orgIds } } });
  await db.user.deleteMany({ where: { email: { in: userEmails } } });
  await db.$disconnect();
});

const morning = [{ name: 'Morning', startTime: '08:00' }];

/** A published day tour starting at 08:00 every day, 10 seats; no deposit unless given. */
async function tour(extra: object = {}, organizationId = org.id): Promise<string> {
  return (
    await db.service.create({
      data: {
        organizationId,
        name: `Day ${randomUUID().slice(0, 8)}`,
        status: 'PUBLISHED',
        durationMinutes: 480,
        defaultCapacity: 10,
        adultPrice: 150000,
        privatePrice: 900000,
        departurePeriods: morning,
        ...extra,
      },
    })
  ).id;
}

/** The Manila date `days` from today. */
const day = (days: number) => toLocal(new Date(Date.now() + days * DAY), TZ).date;
/** The start at `time` on the Manila date `days` from today, as the lists send it. */
const startOn = (days: number, time = '08:00') => fromLocal(day(days), time, TZ).toISOString();

function staffBook(
  target: { departureId?: string; start?: { serviceId: string; startsAt: string } },
  extra: object = {},
  organization: BookingOrganization = org,
) {
  return createBooking(
    db,
    organization,
    { kind: 'STAFF', actorId: owner.id },
    {
      idempotencyKey: randomUUID(),
      ...target,
      adults: 2,
      children: 0,
      infants: 0,
      isPrivate: false,
      source: 'WALK_IN',
      sourceNote: '',
      guest: { name: 'Ana Reyes', phone: '0917 555 0101' },
      notes: '',
      ...extra,
    },
  );
}

function guestBook(body: object) {
  return request(app)
    .post(`/api/v1/public/organizations/${org.slug}/bookings`)
    .set('origin', WEB_ORIGIN)
    .set('x-forwarded-for', nextClientIp())
    .send({
      idempotencyKey: randomUUID(),
      adults: 2,
      guest: { name: 'Juan Dela Cruz', phone: '0917 123 4567', email: 'juan@example.test' },
      ...body,
    });
}

function setSeats(who: Person, body: object) {
  return request(app)
    .put(`/api/v1/organizations/${org.id}/departures/by-start`)
    .set('origin', WEB_ORIGIN)
    .set('cookie', who.cookie)
    .send(body);
}

const errorOf = (res: request.Response) => errorResponseSchema.parse(res.body).error;
const departuresOf = (serviceId: string) =>
  db.departure.findMany({
    where: { serviceId },
    select: { startsAt: true, capacity: true, seatsTaken: true, periodName: true, status: true },
  });

describe('booking a start (ADR-0015 decision 4)', () => {
  it('creates the departure on the first booking, with the default seats, and reuses it after', async () => {
    const serviceId = await tour();
    const start = { serviceId, startsAt: startOn(5) };
    const first = await staffBook({ start });
    expect(first.booking.departure!.startsAt).toBe(start.startsAt);
    await staffBook({ start }, { adults: 3 });
    expect(await departuresOf(serviceId)).toEqual([
      {
        startsAt: new Date(start.startsAt),
        capacity: 10,
        seatsTaken: 5,
        periodName: 'Morning',
        status: 'SCHEDULED',
      },
    ]);
  });

  it('creates one departure and never oversells, even for simultaneous first bookings', async () => {
    const serviceId = await tour();
    const start = { serviceId, startsAt: startOn(6) };
    const results = await Promise.allSettled(
      [1, 2, 3, 4, 5].map(() => staffBook({ start }, { adults: 3 })),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(3);
    const rows = await departuresOf(serviceId);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.seatsTaken).toBe(9);
  });

  it('creates nothing when the booking is refused', async () => {
    const serviceId = await tour();
    await expect(
      staffBook({ start: { serviceId, startsAt: startOn(5) } }, { adults: 11 }),
    ).rejects.toThrow('Only 10 seats are left.');
    expect(await departuresOf(serviceId)).toEqual([]);
  });

  it('refuses a time the tour does not start at, a start that has passed, or one past two years', async () => {
    const serviceId = await tour();
    await expect(
      staffBook({ start: { serviceId, startsAt: startOn(5, '09:00') } }),
    ).rejects.toThrow(NOT_A_START_MESSAGE);
    await expect(staffBook({ start: { serviceId, startsAt: startOn(-1) } })).rejects.toThrow(
      START_PASSED_MESSAGE,
    );
    await expect(staffBook({ start: { serviceId, startsAt: startOn(731) } })).rejects.toThrow(
      'Book at most 2 years ahead.',
    );
    const noPeriods = await tour({ departurePeriods: [] });
    await expect(
      staffBook({ start: { serviceId: noPeriods, startsAt: startOn(5) } }),
    ).rejects.toThrow(NOT_A_START_MESSAGE);
    expect(await db.departure.count({ where: { serviceId: { in: [serviceId, noPeriods] } } })).toBe(
      0,
    );
  });

  it('refuses dates the tour does not run: closed, or a weekday off, departures there included', async () => {
    const offDay = weekdayOf(day(6));
    const serviceId = await tour({
      operatingWeekdays: [1, 2, 3, 4, 5, 6, 7].filter((d) => d !== offDay),
    });
    await db.serviceClosedDate.create({
      data: { organizationId: org.id, serviceId, date: new Date(`${day(5)}T00:00:00Z`) },
    });
    await expect(staffBook({ start: { serviceId, startsAt: startOn(5) } })).rejects.toThrow(
      DATE_CLOSED_MESSAGE,
    );
    await expect(staffBook({ start: { serviceId, startsAt: startOn(6) } })).rejects.toThrow(
      DATE_CLOSED_MESSAGE,
    );
    expect(await db.departure.count({ where: { serviceId } })).toBe(0);

    const existing = await db.departure.create({
      data: { organizationId: org.id, serviceId, startsAt: new Date(startOn(5)), capacity: 10 },
    });
    await expect(staffBook({ departureId: existing.id })).rejects.toThrow(DATE_CLOSED_MESSAGE);
    const res = await guestBook({ departureId: existing.id });
    expect(res.status).toBe(409);
    expect(errorOf(res).message).toBe(DATE_CLOSED_MESSAGE);
    expect((await db.departure.findUniqueOrThrow({ where: { id: existing.id } })).seatsTaken).toBe(
      0,
    );
  });

  it('offers a cancelled start again: booking it creates a new departure beside the cancelled one', async () => {
    const serviceId = await tour();
    const cancelled = await db.departure.create({
      data: {
        organizationId: org.id,
        serviceId,
        startsAt: new Date(startOn(5)),
        capacity: 6,
        status: 'CANCELLED',
      },
    });
    const { booking } = await staffBook({ start: { serviceId, startsAt: startOn(5) } });
    expect(booking.departure!.id).not.toBe(cancelled.id);
    expect(booking.departure!.startsAt).toBe(startOn(5));
    expect(
      (await departuresOf(serviceId)).map((d) => [d.status, d.seatsTaken, d.capacity]).sort(),
    ).toEqual([
      ['CANCELLED', 0, 6],
      ['SCHEDULED', 2, 10],
    ]);
    // The cancelled departure itself still takes nothing.
    await expect(staffBook({ departureId: cancelled.id })).rejects.toThrow(
      'This departure is cancelled.',
    );
  });

  it('a late deposit takes no seats on a date closed after its hold ended (owner decision, 2026-12-12)', async () => {
    const serviceId = await tour({ depositPercent: 30 });
    const res = await guestBook({ start: { serviceId, startsAt: startOn(5) } });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const { reference } = guestBookingResponseSchema.parse(res.body).booking;
    const row = await db.booking.findUniqueOrThrow({
      where: { reference },
      include: { payments: true },
    });
    // The hold ends (as the sweep does: EXPIRED, seats back), then the business closes the date.
    await db.booking.update({ where: { id: row.id }, data: { status: 'EXPIRED' } });
    if (row.departureId === null) throw new Error('Expected a booking on a departure.');
    await db.departure.update({ where: { id: row.departureId }, data: { seatsTaken: 0 } });
    await db.serviceClosedDate.create({
      data: { organizationId: org.id, serviceId, date: new Date(`${day(5)}T00:00:00Z`) },
    });

    const attempt = row.payments[0]!;
    const result = await db.$transaction((tx) =>
      applyPaidCheckout(tx, org.id, {
        checkoutId: attempt.providerReference!,
        state: 'OTHER',
        payment: {
          id: `pay_${randomUUID()}`,
          amount: attempt.amount,
          currency: 'PHP',
          paidAt: new Date(),
          method: 'GCASH',
        },
      }),
    );
    expect(result.outcome).toBe('REFUND_DUE');
    expect((await db.booking.findUniqueOrThrow({ where: { id: row.id } })).status).toBe('EXPIRED');
    expect((await db.payment.findUniqueOrThrow({ where: { id: attempt.id } })).status).toBe(
      'SUCCEEDED',
    );
    expect((await departuresOf(serviceId))[0]?.seatsTaken).toBe(0);
  });

  it("never books another organization's tour, archived tours for staff, or drafts for guests", async () => {
    const otherOrg = await tour({}, orgB.id);
    await expect(
      staffBook({ start: { serviceId: otherOrg, startsAt: startOn(5) } }),
    ).rejects.toThrow('Departure not found');
    const archived = await tour({ status: 'ARCHIVED' });
    await expect(
      staffBook({ start: { serviceId: archived, startsAt: startOn(5) } }),
    ).rejects.toThrow('archived');
    const draft = await tour({ status: 'DRAFT' });
    const res = await guestBook({ start: { serviceId: draft, startsAt: startOn(5) } });
    expect(res.status).toBe(404);
    expect(
      await db.departure.count({ where: { serviceId: { in: [otherOrg, archived, draft] } } }),
    ).toBe(0);
  });

  it('asks for exactly one of a departure and a start', async () => {
    const serviceId = await tour();
    const both = await guestBook({
      departureId: randomUUID(),
      start: { serviceId, startsAt: startOn(5) },
    });
    expect(both.status).toBe(400);
    expect(errorOf(both).message).toBe(PICK_DEPARTURE_MESSAGE);
    const neither = await guestBook({});
    expect(errorOf(neither).message).toBe(PICK_DEPARTURE_MESSAGE);
    const offset = await guestBook({
      start: {
        serviceId,
        startsAt: fromLocal(day(5), '08:00', TZ).toISOString().replace('Z', '+00:00'),
      },
    });
    expect(offset.status).toBe(400);
  });
});

describe('guests booking a start', () => {
  it('books instantly, and a retry with the same key returns the same booking', async () => {
    const serviceId = await tour();
    const body = { idempotencyKey: randomUUID(), start: { serviceId, startsAt: startOn(5) } };
    const first = await guestBook(body);
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    const again = await guestBook(body);
    expect(again.status).toBe(200);
    expect(guestBookingResponseSchema.parse(again.body).booking.reference).toBe(
      guestBookingResponseSchema.parse(first.body).booking.reference,
    );
    expect((await departuresOf(serviceId))[0]?.seatsTaken).toBe(2);

    const other = await guestBook({ ...body, start: { serviceId, startsAt: startOn(6) } });
    expect(other.status).toBe(409);
  });

  it('holds seats with a deposit, opening the checkout before the departure is created', async () => {
    const serviceId = await tour({ depositPercent: 30 });
    const res = await guestBook({ start: { serviceId, startsAt: startOn(5) } });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const { booking } = guestBookingResponseSchema.parse(res.body);
    const row = await db.booking.findUniqueOrThrow({
      where: { reference: booking.reference },
      select: { status: true, seatsHeld: true, depositAmount: true },
    });
    expect(row).toEqual({ status: 'PENDING', seatsHeld: 2, depositAmount: 90000 });
    expect((await departuresOf(serviceId))[0]?.seatsTaken).toBe(2);
  });

  it('keeps unpaid holds to half of a start not created yet', async () => {
    const serviceId = await tour({ depositPercent: 30 });
    const res = await guestBook({ start: { serviceId, startsAt: startOn(5) }, adults: 6 });
    expect(res.status).toBe(409);
    expect(errorOf(res).message).toContain('Only 5 seats');
    expect(await departuresOf(serviceId)).toEqual([]);
  });

  it('books a private package by its start, which closes the open dates during its days', async () => {
    const serviceId = await tour({
      tourType: 'PACKAGE',
      durationDays: 3,
      durationNights: 2,
      durationMinutes: 3 * 1440,
    });
    await staffBook({ start: { serviceId, startsAt: startOn(5) } }, { isPrivate: true });
    await expect(staffBook({ start: { serviceId, startsAt: startOn(6) } })).rejects.toThrow(
      PACKAGE_HELD_MESSAGE,
    );
    await staffBook({ start: { serviceId, startsAt: startOn(8) } });
    expect((await departuresOf(serviceId)).map((d) => d.seatsTaken).sort()).toEqual([10, 2]);
  });
});

describe('setting the seats of a start', () => {
  it('creates the departure with the seats given, then changes it', async () => {
    const serviceId = await tour();
    const start = { serviceId, startsAt: startOn(5) };
    const created = await setSeats(owner, { ...start, capacity: 15 });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const departure = departureResponseSchema.parse(created.body).departure;
    expect(departure).toMatchObject({ capacity: 15, seatsLeft: 15, periodName: 'Morning' });
    expect(departure.id).not.toBeNull();

    const changed = await setSeats(owner, { ...start, capacity: 12 });
    expect(changed.status).toBe(200);
    expect(departureResponseSchema.parse(changed.body).departure).toMatchObject({
      id: departure.id,
      capacity: 12,
    });
    expect(await db.departure.count({ where: { serviceId } })).toBe(1);
  });

  it('refuses staff, other organizations, bad starts and closed dates', async () => {
    const serviceId = await tour();
    expect((await setSeats(staff, { serviceId, startsAt: startOn(5), capacity: 12 })).status).toBe(
      403,
    );
    const otherOrg = await tour({}, orgB.id);
    expect(
      (await setSeats(owner, { serviceId: otherOrg, startsAt: startOn(5), capacity: 12 })).status,
    ).toBe(404);
    const badTime = await setSeats(owner, {
      serviceId,
      startsAt: startOn(5, '09:00'),
      capacity: 12,
    });
    expect(badTime.status).toBe(400);
    expect(errorOf(badTime).message).toBe(NOT_A_START_MESSAGE);
    await db.serviceClosedDate.create({
      data: { organizationId: org.id, serviceId, date: new Date(`${day(7)}T00:00:00Z`) },
    });
    const closed = await setSeats(owner, { serviceId, startsAt: startOn(7), capacity: 12 });
    expect(closed.status).toBe(409);
    expect(errorOf(closed).message).toBe(DATE_CLOSED_MESSAGE);
    expect(await db.departure.count({ where: { serviceId: { in: [serviceId, otherOrg] } } })).toBe(
      0,
    );
  });
});
