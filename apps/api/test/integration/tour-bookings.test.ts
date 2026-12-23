import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import { createCredentialUser } from '@agova/auth';
import { createMemorySender } from '@agova/notifications';
import { paymentKeysKey, sealSecret } from '@agova/payments';
import {
  BOOKING_HOLD_MINUTES,
  errorResponseSchema,
  guestBookingResponseSchema,
  publicDeparturesResponseSchema,
} from '@agova/validation';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  cancelBooking,
  createBooking,
  GUEST_PRIVATE_MESSAGE,
  HOLD_COOLDOWN_MESSAGE,
  type BookingOrganization,
} from '../../src/bookings/bookings';
import { PACKAGE_BUSY_MESSAGE, PACKAGE_HELD_MESSAGE } from '../../src/bookings/package-window';
import { listDepartures } from '../../src/departures/departures';
import { createLogger } from '../../src/logger';
import { createOrganization } from '../../src/organizations/service';
import { secretKeyContext } from '../../src/payments/gateway';
import { sweepHolds, type HoldSweepDeps } from '../../src/payments/holds';
import { applyPaidCheckout } from '../../src/payments/settle';
import { bookingLinkKey } from '../../src/public/bookings';
import { createBookingNotifier } from '../../src/public/notify';
import { buildTestApp, nextClientIp, TEST_PAYMENT_KEYS_SECRET, WEB_ORIGIN } from '../helpers';
import { integrationDb } from './db';

// Tour booking rules (ADR-0014 decisions 2, 4, 5 and 6) against real PostgreSQL: private-only
// tours, private packages closing the tour's other departures during their days, and private
// trips booked online with a deposit.
const db = integrationDb();
const sender = createMemorySender();
const { app, gateway, auth } = buildTestApp({ db, emailSender: sender });
const keysKey = paymentKeysKey(TEST_PAYMENT_KEYS_SECRET);
const tag = randomUUID();
const short = tag.slice(0, 8);
const DAY = 86400000;
const userEmails: string[] = [];
const orgIds: string[] = [];
const quiet = createLogger(
  { LOG_LEVEL: 'error' },
  new Writable({ write: (_chunk, _encoding, callback) => callback() }),
);
const deps: HoldSweepDeps = {
  db,
  client: gateway.client,
  keysKey,
  liveKeysOnly: false,
  notifier: createBookingNotifier({
    db,
    sender,
    webOrigin: WEB_ORIGIN,
    linkKey: bookingLinkKey('tour-bookings-test-link-secret'),
  }),
  log: quiet,
  organizationIds: orgIds,
};

let ownerId: string;
let org: BookingOrganization & { slug: string };
/** One week ahead, at a whole hour; departures are placed in days from here. */
const base = new Date(Math.ceil((Date.now() + 7 * DAY) / 3_600_000) * 3_600_000);

beforeAll(async () => {
  const email = `tours-owner-${tag}@example.test`;
  userEmails.push(email);
  ownerId = (
    await createCredentialUser(auth, {
      email,
      password: `Pw-${randomUUID()}`,
      name: 'Owner',
      emailVerified: true,
    })
  ).id;
  const slug = `tr-${short}`;
  const { id } = await createOrganization(db, {
    name: `Tours ${tag}`,
    timezone: 'Asia/Manila',
    currency: 'PHP',
    slug,
    ownerUserId: ownerId,
  });
  orgIds.push(id);
  const secretKey = `sk_test_tr${short}key`;
  await db.organizationGateway.create({
    data: {
      organizationId: id,
      provider: 'PAYMONGO',
      mode: 'TEST',
      publicKey: `pk_test_tr${short}`,
      secretKeyCiphertext: sealSecret(keysKey, secretKey, secretKeyContext(id)),
      secretKeyLast4: secretKey.slice(-4),
      webhookId: `hook_tr_${short}`,
      webhookSecretCiphertext: 'v1.unused',
    },
  });
  org = { id, slug, timezone: 'Asia/Manila', currency: 'PHP' };
});

afterAll(async () => {
  await db.payment.deleteMany({ where: { organizationId: { in: orgIds } } });
  await db.booking.deleteMany({ where: { organizationId: { in: orgIds } } });
  await db.organization.deleteMany({ where: { id: { in: orgIds } } });
  await db.user.deleteMany({ where: { email: { in: userEmails } } });
  await db.$disconnect();
});

/** A published day tour with joiners and a private price; no deposit unless given. */
async function dayTour(extra: object = {}): Promise<string> {
  return (
    await db.service.create({
      data: {
        organizationId: org.id,
        name: `Day ${randomUUID().slice(0, 8)}`,
        status: 'PUBLISHED',
        durationMinutes: 480,
        defaultCapacity: 10,
        adultPrice: 150000,
        privatePrice: 900000,
        ...extra,
      },
    })
  ).id;
}

/** A published 3-day / 2-night package with joiners and a private price. */
function packageTour(extra: object = {}): Promise<string> {
  return dayTour({
    tourType: 'PACKAGE',
    durationDays: 3,
    durationNights: 2,
    durationMinutes: 3 * 1440,
    ...extra,
  });
}

/** A departure `days` days (and `hours` hours) after `base`. */
async function departure(serviceId: string, days: number, hours = 0): Promise<string> {
  return (
    await db.departure.create({
      data: {
        organizationId: org.id,
        serviceId,
        startsAt: new Date(base.getTime() + days * DAY + hours * 3_600_000),
        capacity: 10,
      },
    })
  ).id;
}

function staffBook(departureId: string, extra: object = {}) {
  return createBooking(
    db,
    org,
    { kind: 'STAFF', actorId: ownerId },
    {
      idempotencyKey: randomUUID(),
      departureId,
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

function guestBook(departureId: string, extra: object = {}) {
  return request(app)
    .post(`/api/v1/public/organizations/${org.slug}/bookings`)
    .set('origin', WEB_ORIGIN)
    .set('x-forwarded-for', nextClientIp())
    .send({
      idempotencyKey: randomUUID(),
      departureId,
      adults: 2,
      guest: { name: 'Juan Dela Cruz', phone: '0917 123 4567', email: 'juan@example.test' },
      ...extra,
    });
}

const errorOf = (res: request.Response) => errorResponseSchema.parse(res.body).error;
const seatsOf = (id: string) =>
  db.departure.findUniqueOrThrow({
    where: { id },
    select: { seatsTaken: true, isPrivate: true },
  });
const refusal = (message: string) => ({ code: 'CONFLICT', message });
async function publicDepartures(serviceId: string) {
  const res = await request(app)
    .get(`/api/v1/public/organizations/${org.slug}/departures`)
    .query({
      from: new Date(base.getTime() - 3 * DAY).toISOString().slice(0, 10),
      to: new Date(base.getTime() + 10 * DAY).toISOString().slice(0, 10),
      serviceId,
    });
  expect(res.status).toBe(200);
  return new Map(publicDeparturesResponseSchema.parse(res.body).departures.map((d) => [d.id, d]));
}

describe('booking modes (ADR-0014 decision 2)', () => {
  it('a private-only tour takes private groups of every age, never joiners', async () => {
    const tour = await dayTour({
      joinerEnabled: false,
      adultPrice: null,
      privatePrice: 800000,
    });
    const dep = await departure(tour, 0);
    await expect(staffBook(dep)).rejects.toMatchObject({
      code: 'BAD_REQUEST',
      message: 'This tour is private only. Book it as a private trip.',
    });
    const { booking } = await staffBook(dep, { children: 1, infants: 1, isPrivate: true });
    expect(booking).toMatchObject({ status: 'CONFIRMED', isPrivate: true, seatsHeld: 10 });
    expect(booking.price.priceAmount).toBe(800000);
  });

  it('a private day tour holds only its own departure (decision 4)', async () => {
    const tour = await dayTour();
    const morning = await departure(tour, 0);
    const afternoon = await departure(tour, 0, 5);
    await staffBook(morning, { isPrivate: true });
    const { booking } = await staffBook(afternoon);
    expect(booking.status).toBe('CONFIRMED');
    expect(await seatsOf(afternoon)).toEqual({ seatsTaken: 2, isPrivate: false });
  });
});

describe('private rates by group size (owner decision 2026-12-18)', () => {
  const tiers = [
    { upTo: 2, amount: 200000 },
    { upTo: 4, amount: 350000 },
  ];

  it('price a private group by its adults and children, infants not counted', async () => {
    const tour = await dayTour({
      childPrice: 100000,
      infantPrice: 0,
      privatePrice: null,
      privateTiers: tiers,
    });
    const small = await staffBook(await departure(tour, 0), {
      isPrivate: true,
      infants: 2,
    });
    expect(small.booking.price.priceAmount).toBe(200000);
    const { booking } = await staffBook(await departure(tour, 1), {
      isPrivate: true,
      children: 1,
    });
    expect(booking.price.lines[0]).toMatchObject({
      label: 'Private trip, up to 4 guests',
      amount: 350000,
    });
  });

  it('refuse a group larger than the last rate, unless staff set the price', async () => {
    const tour = await dayTour({
      joinerEnabled: false,
      adultPrice: null,
      privatePrice: null,
      privateTiers: tiers,
      depositPercent: 30,
    });
    const dep = await departure(tour, 0);
    expect((await publicDepartures(tour)).get(dep)).toMatchObject({
      privateAvailable: true,
      privateOnline: true,
    });
    const message = 'Private rates go up to 4 guests. For a larger group, contact the business.';
    const res = await guestBook(dep, { isPrivate: true, adults: 5 });
    expect(res.status).toBe(400);
    expect(errorOf(res).message).toBe(message);
    await expect(staffBook(dep, { isPrivate: true, adults: 5 })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
      message,
    });
    expect(await seatsOf(dep)).toEqual({ seatsTaken: 0, isPrivate: false });
    const { booking } = await staffBook(dep, {
      isPrivate: true,
      adults: 5,
      priceOverride: { amount: 450000, reason: 'Group of five' },
    });
    expect(booking.price).toMatchObject({ priceAmount: 450000, overrideReason: 'Group of five' });
  });

  it('take the deposit from the rate online', async () => {
    const tour = await dayTour({ privatePrice: null, privateTiers: tiers, depositPercent: 30 });
    const res = await guestBook(await departure(tour, 0), { isPrivate: true });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const { booking } = guestBookingResponseSchema.parse(res.body);
    const row = await db.booking.findUniqueOrThrow({
      where: { reference: booking.reference },
      select: { depositAmount: true },
    });
    expect(row.depositAmount).toBe(60000);
  });
});

describe('private packages (ADR-0014 decision 5)', () => {
  it('close the tour’s other departures during their days, until cancelled', async () => {
    const tour = await packageTour();
    const before = await departure(tour, -2);
    const held = await departure(tour, 0);
    const next = await departure(tour, 1);
    const last = await departure(tour, 2, 23);
    const after = await departure(tour, 3); // starts as the package ends
    const otherTour = await departure(await packageTour(), 1);

    const { booking } = await staffBook(held, { isPrivate: true });
    expect(await seatsOf(held)).toEqual({ seatsTaken: 10, isPrivate: true });

    for (const closed of [before, next, last]) {
      await expect(staffBook(closed)).rejects.toMatchObject(refusal(PACKAGE_HELD_MESSAGE));
      await expect(staffBook(closed, { isPrivate: true })).rejects.toMatchObject(
        refusal(PACKAGE_BUSY_MESSAGE),
      );
      expect(await seatsOf(closed)).toEqual({ seatsTaken: 0, isPrivate: false });
    }
    expect((await staffBook(after)).booking.status).toBe('CONFIRMED');
    expect((await staffBook(otherTour)).booking.status).toBe('CONFIRMED');

    // Guests see them closed, not full.
    const listed = await publicDepartures(tour);
    for (const closed of [before, next, last]) {
      expect(listed.get(closed)).toMatchObject({
        seatsLeft: 0,
        onlineSeatsLeft: 0,
        privateAvailable: false,
        privateOnline: false,
        closed: true,
      });
    }
    expect(listed.get(after)).toMatchObject({
      seatsLeft: 8,
      privateAvailable: false,
      closed: false,
    });

    const cancelled = await cancelBooking(db, org, ownerId, booking.id, 'Group cancelled');
    expect(cancelled.changed).toBe(true);
    expect((await staffBook(next)).booking.status).toBe('CONFIRMED');
  });

  it('need the tour’s other departures during their days empty', async () => {
    const tour = await packageTour();
    const held = await departure(tour, 0);
    const busy = await departure(tour, 2);
    await staffBook(busy);
    await expect(staffBook(held, { isPrivate: true })).rejects.toMatchObject(
      refusal(PACKAGE_BUSY_MESSAGE),
    );
    expect(await seatsOf(held)).toEqual({ seatsTaken: 0, isPrivate: false });
    expect((await publicDepartures(tour)).get(held)).toMatchObject({
      seatsLeft: 10,
      privateAvailable: false,
    });
    // A cancelled departure in the way does not count.
    const other = await packageTour();
    const free = await departure(other, 0);
    const gone = await departure(other, 1);
    await db.departure.update({ where: { id: gone }, data: { status: 'CANCELLED' } });
    expect((await staffBook(free, { isPrivate: true })).booking.isPrivate).toBe(true);
  });

  it('close a departure scheduled later during their days', async () => {
    const tour = await packageTour();
    const held = await departure(tour, 0);
    await staffBook(held, { isPrivate: true });
    const added = await departure(tour, 1, 3);
    await expect(staffBook(added)).rejects.toMatchObject(refusal(PACKAGE_HELD_MESSAGE));
    expect((await publicDepartures(tour)).get(added)).toMatchObject({ seatsLeft: 0 });
  });

  it('keep a departure between two of them closed until both end', async () => {
    const tour = await packageTour();
    const first = await departure(tour, 0);
    const second = await departure(tour, 4);
    const between = await departure(tour, 2);
    const a = await staffBook(first, { isPrivate: true });
    await staffBook(second, { isPrivate: true });
    await cancelBooking(db, org, ownerId, a.booking.id, 'Group cancelled');
    await expect(staffBook(between)).rejects.toMatchObject(refusal(PACKAGE_HELD_MESSAGE));
  });

  it('make shared bookings and new departures of the tour wait while one is booked', async () => {
    // A shared booking or a new departure in flight holds the tour's service row shared; a
    // private booking takes it exclusively, so it waits for them (and they for it), and no
    // departure created meanwhile slips past the package's check.
    const tour = await packageTour();
    const held = await departure(tour, 0);
    let release: (() => void) | undefined;
    let locked: (() => void) | undefined;
    const isLocked = new Promise<void>((resolve) => (locked = resolve));
    const inFlight = db.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM service WHERE id = ${tour}::uuid FOR SHARE`;
        locked!();
        await new Promise<void>((resolve) => (release = resolve));
      },
      { timeout: 10_000 },
    );
    await isLocked;
    const booking = staffBook(held, { isPrivate: true });
    const first = await Promise.race([
      booking.then(() => 'booked'),
      new Promise((resolve) => setTimeout(() => resolve('waiting'), 500)),
    ]);
    expect(first).toBe('waiting');
    release!();
    await inFlight;
    expect((await booking).booking.isPrivate).toBe(true);
  });

  it('never let two overlapping private packages, or a package and joiners, both in', async () => {
    for (let round = 0; round < 4; round++) {
      const tour = await packageTour();
      const a = await departure(tour, 0);
      const b = await departure(tour, 1);
      const results = await Promise.allSettled([
        staffBook(a, { isPrivate: true }),
        staffBook(b, round % 2 === 0 ? { isPrivate: true } : {}),
      ]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      const rejected = results.find((r) => r.status === 'rejected');
      expect(rejected?.reason).toMatchObject({ code: 'CONFLICT' });
      const seats = [await seatsOf(a), await seatsOf(b)];
      expect(seats.filter((s) => s.seatsTaken > 0)).toHaveLength(1);
    }
  });
});

describe('what staff see (ADR-0014)', () => {
  it('lists departures a private package closes, and a booking’s departure period', async () => {
    const tour = await packageTour();
    const held = await departure(tour, 0);
    const next = await departure(tour, 1);
    const after = await departure(tour, 3);
    await db.departure.update({ where: { id: held }, data: { periodName: 'Morning' } });
    const { booking } = await staffBook(held, { isPrivate: true });
    expect(booking.departure!.periodName).toBe('Morning');

    const day = (offset: number) =>
      new Date(base.getTime() + offset * DAY).toLocaleDateString('en-CA', {
        timeZone: 'Asia/Manila',
      });
    const { departures } = await listDepartures(db, org, {
      from: day(-1),
      to: day(4),
      serviceId: tour,
    });
    expect(departures.map((d) => [d.id, d.isPrivate, d.closedByPackage])).toEqual([
      [held, true, false],
      [next, false, true],
      [after, false, false],
    ]);
  });
});

describe('private trips online (ADR-0014 decision 6)', () => {
  it('are held for the deposit, outside the unpaid-hold share', async () => {
    const tour = await dayTour({ depositPercent: 30 });
    const dep = await departure(tour, 0);
    expect((await publicDepartures(tour)).get(dep)).toMatchObject({
      privateAvailable: true,
      privateOnline: true,
    });
    await db.departure.update({ where: { id: dep }, data: { periodName: 'Sunset' } });
    const before = Date.now();
    const res = await guestBook(dep, { isPrivate: true });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const { booking } = guestBookingResponseSchema.parse(res.body);
    // The guest's booking page names the period and the private trip.
    expect(booking).toMatchObject({ isPrivate: true, periodName: 'Sunset' });
    const row = await db.booking.findUniqueOrThrow({
      where: { reference: booking.reference },
      select: { status: true, seatsHeld: true, depositAmount: true, holdExpiresAt: true },
    });
    // Ten seats held unpaid: more than half of the departure, allowed for a private hold.
    expect(row).toMatchObject({ status: 'PENDING', seatsHeld: 10, depositAmount: 270000 });
    const holdMs = row.holdExpiresAt!.getTime() - before;
    expect(holdMs).toBeGreaterThan((BOOKING_HOLD_MINUTES - 1) * 60_000);
    expect(holdMs).toBeLessThanOrEqual(BOOKING_HOLD_MINUTES * 60_000 + 5_000);
    expect(await seatsOf(dep)).toEqual({ seatsTaken: 10, isPrivate: true });
  });

  it('are for the business to book on tours without a deposit, or on request', async () => {
    const plain = await dayTour();
    const onRequest = await dayTour({ depositPercent: 30, confirmationMode: 'ON_REQUEST' });
    for (const tour of [plain, onRequest]) {
      const dep = await departure(tour, 0);
      expect((await publicDepartures(tour)).get(dep)).toMatchObject({
        privateAvailable: true,
        privateOnline: false,
      });
      const res = await guestBook(dep, { isPrivate: true });
      expect(res.status).toBe(409);
      expect(errorOf(res).message).toBe(GUEST_PRIVATE_MESSAGE);
      expect(await seatsOf(dep)).toEqual({ seatsTaken: 0, isPrivate: false });
    }
  });

  it('are for the business to book when there is nothing to pay, such as a price of 0', async () => {
    const tour = await dayTour({ depositPercent: 30, privatePrice: 0 });
    const dep = await departure(tour, 0);
    const res = await guestBook(dep, { isPrivate: true });
    expect(res.status).toBe(409);
    expect(errorOf(res).message).toBe(GUEST_PRIVATE_MESSAGE);
    expect(await seatsOf(dep)).toEqual({ seatsTaken: 0, isPrivate: false });
  });

  it('refuses a private hold on a departure with bookings, before opening a checkout', async () => {
    const tour = await dayTour({ depositPercent: 30 });
    const dep = await departure(tour, 0);
    await staffBook(dep);
    const opened = gateway.checkouts.length;
    const res = await guestBook(dep, { isPrivate: true });
    expect(res.status).toBe(409);
    expect(errorOf(res).message).toBe(
      'This departure already has bookings. A private trip needs every seat free.',
    );
    expect(gateway.checkouts.length).toBe(opened);
  });

  it('an unpaid private package hold reopens the tour when it ends; the cooldown applies', async () => {
    const tour = await packageTour({ depositPercent: 30 });
    const held = await departure(tour, 0);
    const next = await departure(tour, 1);
    const res = await guestBook(held, { isPrivate: true });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const { reference } = guestBookingResponseSchema.parse(res.body).booking;
    await expect(staffBook(next)).rejects.toMatchObject(refusal(PACKAGE_HELD_MESSAGE));

    await db.booking.update({
      where: { reference },
      data: { holdExpiresAt: new Date(Date.now() - 1000) },
    });
    await sweepHolds(deps);
    expect((await db.booking.findUniqueOrThrow({ where: { reference } })).status).toBe('EXPIRED');
    expect(await seatsOf(held)).toEqual({ seatsTaken: 0, isPrivate: false });

    const again = await guestBook(held, { isPrivate: true });
    expect(again.status).toBe(409);
    expect(errorOf(again).message).toBe(HOLD_COOLDOWN_MESSAGE);
    expect((await staffBook(next)).booking.status).toBe('CONFIRMED');
  });

  it('a late deposit takes the seats again only if the package rules still allow it', async () => {
    const pay = async (reference: string) => {
      const row = await db.booking.findUniqueOrThrow({
        where: { reference },
        include: { payments: true },
      });
      const attempt = row.payments[0]!;
      return db.$transaction((tx) =>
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
    };
    const expire = async (reference: string) => {
      await db.booking.update({
        where: { reference },
        data: { holdExpiresAt: new Date(Date.now() - 1000) },
      });
      await sweepHolds(deps);
    };
    const reference = (res: request.Response) =>
      guestBookingResponseSchema.parse(res.body).booking.reference;

    // A private package whose tour got a joiner meanwhile: money owed back.
    const tour = await packageTour({ depositPercent: 30 });
    const held = await departure(tour, 0);
    const next = await departure(tour, 1);
    const late = reference(
      await guestBook(held, { isPrivate: true, guest: { name: 'Late', phone: '0917 000 0001' } }),
    );
    await expire(late);
    await staffBook(next);
    expect((await pay(late)).outcome).toBe('REFUND_DUE');
    expect(await seatsOf(held)).toEqual({ seatsTaken: 0, isPrivate: false });

    // A joiner whose departure a private package closed meanwhile: money owed back.
    const tour2 = await packageTour({ depositPercent: 30 });
    const joined = await departure(tour2, 1);
    const blocker = await departure(tour2, 0);
    const lateJoiner = reference(
      await guestBook(joined, { guest: { name: 'Late', phone: '0917 000 0002' } }),
    );
    await expire(lateJoiner);
    await staffBook(blocker, { isPrivate: true });
    expect((await pay(lateJoiner)).outcome).toBe('REFUND_DUE');
    expect(await seatsOf(joined)).toEqual({ seatsTaken: 0, isPrivate: false });

    // Nothing in the way: confirmed late.
    const tour3 = await packageTour({ depositPercent: 30 });
    const free = await departure(tour3, 0);
    const lateFree = reference(
      await guestBook(free, { isPrivate: true, guest: { name: 'Late', phone: '0917 000 0003' } }),
    );
    await expire(lateFree);
    expect((await pay(lateFree)).outcome).toBe('CONFIRMED_LATE');
    expect(await seatsOf(free)).toEqual({ seatsTaken: 10, isPrivate: true });
  });
});
