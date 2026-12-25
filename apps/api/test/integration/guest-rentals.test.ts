import { randomUUID } from 'node:crypto';
import { createCredentialUser } from '@agova/auth';
import { paymentKeysKey, sealSecret } from '@agova/payments';
import {
  errorResponseSchema,
  guestBookingResponseSchema,
  publicCatalogResponseSchema,
  publicRentalAvailabilityResponseSchema,
} from '@agova/validation';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRentalOutage } from '../../src/bookings/rental-outages';
import { DEPOSIT_UNAVAILABLE_MESSAGE, RENTAL_COOLDOWN_MESSAGE } from '../../src/bookings/bookings';
import {
  RENTAL_DATE_CLOSED,
  RENTAL_PICKUP_PASSED,
  RENTAL_TOO_FAR_AHEAD,
  rentalFreeMessage,
  rentalOnlineMessage,
  rentalShareMessage,
  UNPAID_RENTALS_MESSAGE,
} from '../../src/bookings/rentals';
import { createOrganization } from '../../src/organizations/service';
import { secretKeyContext } from '../../src/payments/gateway';
import { CONNECTION_HOLDS_MESSAGE } from '../../src/public/connection-holds';
import { buildTestApp, nextClientIp, TEST_PAYMENT_KEYS_SECRET, WEB_ORIGIN } from '../helpers';
import { integrationDb } from './db';

// Guests booking rentals online, with the deposit (ADR-0021), against real PostgreSQL and a
// stand-in for PayMongo. Allocation itself is in rental-bookings.test.ts.
//   paid: PayMongo connected.   plain: nothing connected.

const db = integrationDb();
const built = buildTestApp({ db });
const { app, gateway, emails } = built;
const keysKey = paymentKeysKey(TEST_PAYMENT_KEYS_SECRET);
const tag = randomUUID();
const short = tag.slice(0, 8);
const SECRET_KEY = `sk_test_${short}secretkey`;
const orgIds: string[] = [];
const ownerEmail = `guest-rentals-${tag}@example.test`;

let ownerId: string;
let paid: { id: string; slug: string };
let plain: { id: string; slug: string };

async function org(prefix: string, connected: boolean) {
  const slug = `${prefix}-${short}`;
  const { id } = await createOrganization(db, {
    name: `Guest rentals ${prefix} ${tag}`,
    timezone: 'Asia/Manila',
    currency: 'PHP',
    slug,
    ownerUserId: ownerId,
  });
  orgIds.push(id);
  if (connected) {
    await db.organizationGateway.create({
      data: {
        organizationId: id,
        provider: 'PAYMONGO',
        mode: 'TEST',
        publicKey: `pk_test_${short}public`,
        secretKeyCiphertext: sealSecret(keysKey, SECRET_KEY, secretKeyContext(id)),
        secretKeyLast4: SECRET_KEY.slice(-4),
        webhookId: `hook_${prefix}_${short}`,
        webhookSecretCiphertext: 'v1.unused',
      },
    });
  }
  return { id, slug };
}

beforeAll(async () => {
  ownerId = (
    await createCredentialUser(built.auth, {
      email: ownerEmail,
      password: `Pw-${randomUUID()}`,
      name: 'Owner',
      emailVerified: true,
    })
  ).id;
  paid = await org('gr', true);
  plain = await org('gp', false);
});

afterAll(async () => {
  await db.payment.deleteMany({ where: { organizationId: { in: orgIds } } });
  await db.booking.deleteMany({ where: { organizationId: { in: orgIds } } });
  await db.rentalOutage.deleteMany({ where: { organizationId: { in: orgIds } } });
  await db.organization.deleteMany({ where: { id: { in: orgIds } } });
  await db.user.deleteMany({ where: { email: ownerEmail } });
  await db.$disconnect();
});

/** A published rental with its units: 4 scooters at ₱500 a day or ₱200 an hour. */
async function rental(orgId: string, extra: object = {}, itemCount = 4): Promise<string> {
  const { id } = await db.service.create({
    data: {
      organizationId: orgId,
      kind: 'RENTAL',
      name: `Scooter ${randomUUID().slice(0, 8)}`,
      status: 'PUBLISHED',
      durationMinutes: 120,
      defaultCapacity: itemCount,
      guestsPerUnit: 2,
      hourlyPrice: 20000,
      dailyPrice: 50000,
      minHours: 2,
      minDays: 1,
      opensAtMinute: 7 * 60,
      closesAtMinute: 19 * 60,
      rentalPlace: 'Front desk',
      heldAtPickup: 'An ID per scooter',
      ...extra,
    },
  });
  await db.rentalUnit.createMany({
    data: Array.from({ length: itemCount }, (_, i) => ({
      organizationId: orgId,
      serviceId: id,
      number: i + 1,
    })),
    skipDuplicates: true,
  });
  return id;
}

/** A local date in Asia/Manila `days` from today. */
const ahead = (days: number) =>
  new Date(Date.now() + 8 * 3_600_000 + days * 86_400_000).toISOString().slice(0, 10);

let phone = 0;
const nextPhone = () => `+63917${String(1000000 + ++phone)}`;

const body = (serviceId: string, extra: object = {}) => ({
  idempotencyKey: randomUUID(),
  serviceId,
  date: ahead(10),
  startTime: '09:00',
  unit: 'DAY',
  length: 2,
  count: 1,
  guests: 2,
  guest: { name: 'Ana Reyes', phone: nextPhone() },
  ...extra,
});

const book = (slug: string, payload: object, ip = nextClientIp()) =>
  request(app)
    .post(`/api/v1/public/organizations/${slug}/bookings/rentals`)
    .set('origin', WEB_ORIGIN)
    .set('x-forwarded-for', ip)
    .send(payload);

const free = (slug: string, serviceId: string, query: object = {}) =>
  request(app)
    .get(`/api/v1/public/organizations/${slug}/rentals/${serviceId}/availability`)
    .set('x-forwarded-for', nextClientIp())
    .query({ date: ahead(10), startTime: '09:00', unit: 'DAY', length: '2', ...query });

const errorOf = (res: request.Response) => errorResponseSchema.parse(res.body).error;
const viewOf = (res: request.Response) => {
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return guestBookingResponseSchema.parse(res.body).booking;
};
const freeOf = async (res: request.Test) => {
  const got = await res;
  expect(got.status, JSON.stringify(got.body)).toBe(200);
  const { free: all, onlineFree } = publicRentalAvailabilityResponseSchema.parse(
    got.body,
  ).availability;
  return [all, onlineFree];
};

describe('the public catalog', () => {
  it('lists published rentals apart from trips, without how many there are', async () => {
    const id = await rental(plain.id);
    const draft = await rental(plain.id, { status: 'DRAFT' });
    const deposit = await rental(plain.id, { depositPercent: 30 });
    const res = await request(app).get(`/api/v1/public/organizations/${plain.slug}`);
    const catalog = publicCatalogResponseSchema.parse(res.body);
    const listed = catalog.rentals.find((r) => r.id === id);
    expect(listed).toMatchObject({
      hourlyPrice: 20000,
      dailyPrice: 50000,
      place: 'Front desk',
      heldAtPickup: 'An ID per scooter',
      bookableOnline: true,
    });
    expect(JSON.stringify(res.body)).not.toContain('defaultCapacity');
    expect(catalog.rentals.map((r) => r.id)).not.toContain(draft);
    expect(catalog.services).toEqual([]);
    // Its deposit cannot be paid online here.
    expect(catalog.rentals.find((r) => r.id === deposit)?.bookableOnline).toBe(false);
  });
});

describe('what is free for a guest', () => {
  it('counts the items free, and half of them online when a deposit is taken', async () => {
    expect(await freeOf(free(plain.slug, await rental(plain.id)))).toEqual([4, 2]);
    expect(await freeOf(free(paid.slug, await rental(paid.id, { depositPercent: 30 })))).toEqual([
      4, 2,
    ]);
  });

  it('refuses a period nobody can book, with the reason', async () => {
    const id = await rental(plain.id);
    const passed = await free(plain.slug, id, { date: ahead(-1) });
    expect(passed.status).toBe(409);
    expect(errorOf(passed).message).toBe(RENTAL_PICKUP_PASSED);
    expect((await free(plain.slug, id, { unit: 'HOUR', length: '1' })).status).toBe(400);
    expect((await free(plain.slug, id, { startTime: '05:00' })).status).toBe(400);
    await db.serviceClosedDate.create({
      data: {
        organizationId: plain.id,
        serviceId: id,
        date: new Date(`${ahead(10)}T00:00:00Z`),
      },
    });
    const closed = await free(plain.slug, id);
    expect(closed.status).toBe(409);
    expect(errorOf(closed).message).toBe(RENTAL_DATE_CLOSED);
  });

  it('does not know another business’s rental, or an unpublished one', async () => {
    const other = await rental(paid.id);
    const draft = await rental(plain.id, { status: 'DRAFT' });
    expect((await free(plain.slug, other)).status).toBe(404);
    expect((await free(plain.slug, draft)).status).toBe(404);
    expect((await book(plain.slug, body(other))).status).toBe(404);
    expect((await book(plain.slug, body(draft))).status).toBe(404);
    expect(await db.booking.count({ where: { rentalServiceId: { in: [other, draft] } } })).toBe(0);
  });
});

describe('items out of use', () => {
  const takeOut = async (orgId: string, serviceId: string, count: number) => {
    const result = await createRentalOutage(db, { id: orgId, timezone: 'Asia/Manila' }, serviceId, {
      idempotencyKey: randomUUID(),
      count,
      startDate: null,
      lastDate: null,
      note: 'Private: broken brakes',
    });
    expect('outage' in result).toBe(true);
  };

  it('are not free for guests, whose online share is of the ones left', async () => {
    const id = await rental(plain.id);
    await takeOut(plain.id, id, 2);
    expect(await freeOf(free(plain.slug, id))).toEqual([2, 1]);
    const two = await book(plain.slug, body(id, { count: 2 }));
    expect(two.status).toBe(409);
    expect(errorOf(two).message).toBe(rentalShareMessage(1));
    const three = await book(plain.slug, body(id, { count: 3 }));
    expect(errorOf(three).message).toBe(rentalFreeMessage(2, 3));
    viewOf(await book(plain.slug, body(id)));

    const withDeposit = await rental(paid.id, { depositPercent: 30 });
    await takeOut(paid.id, withDeposit, 2);
    expect(await freeOf(free(paid.slug, withDeposit))).toEqual([2, 1]);
  });

  it('are never told to guests', async () => {
    const id = await rental(plain.id);
    await takeOut(plain.id, id, 4);
    const answers = await Promise.all([
      request(app).get(`/api/v1/public/organizations/${plain.slug}`),
      free(plain.slug, id),
      book(plain.slug, body(id)),
    ]);
    expect(answers.map((a) => a.status)).toEqual([200, 200, 409]);
    for (const a of answers) {
      expect(JSON.stringify(a.body)).not.toMatch(/broken brakes|out of use|outage/i);
    }
  });
});

describe('booking without a deposit', () => {
  it('confirms at once, holds the items and emails the guest', async () => {
    const id = await rental(plain.id);
    const email = `ana-${short}@example.test`;
    const payload = body(id, {
      count: 2,
      guests: 3,
      guest: { name: 'Ana Reyes', phone: nextPhone(), email },
    });
    const view = viewOf(await book(plain.slug, payload));
    expect(view).toMatchObject({
      status: 'CONFIRMED',
      adults: 3,
      deposit: null,
      toPayAmount: 200000,
      rental: { count: 2, returnDate: ahead(12), heldAtPickup: 'An ID per scooter' },
    });
    expect(await freeOf(free(plain.slug, id))).toEqual([2, 2]);
    const saved = await db.booking.findFirstOrThrow({ where: { rentalServiceId: id } });
    expect(saved).toMatchObject({ source: 'ONLINE', createdById: null });
    await expect
      .poll(() => emails.sent.find((m) => m.to === email)?.text)
      .toContain('Held at pick-up: An ID per scooter');

    // The same request again is the same booking; a different one with its key is refused.
    const again = await book(plain.slug, payload);
    expect(again.status).toBe(200);
    expect(guestBookingResponseSchema.parse(again.body).booking.reference).toBe(view.reference);
    expect((await book(plain.slug, { ...payload, count: 3 })).status).toBe(409);
  });

  it('takes nothing only staff may set', async () => {
    const id = await rental(plain.id);
    for (const extra of [
      { source: 'WALK_IN' },
      { priceOverride: { amount: 0, reason: 'free' } },
      { depositAmount: 0 },
    ]) {
      expect((await book(plain.slug, body(id, extra))).status).toBe(400);
    }
  });

  it('says how many are free when there are too few', async () => {
    const id = await rental(plain.id, {}, 1);
    viewOf(await book(plain.slug, body(id)));
    const res = await book(plain.slug, body(id));
    expect(res.status).toBe(409);
    expect(errorOf(res).message).toBe(rentalFreeMessage(0, 1));
  });

  it('takes at most half of the items in one booking', async () => {
    const id = await rental(plain.id, {}, 5);
    const res = await book(plain.slug, body(id, { count: 4 }));
    expect(res.status).toBe(409);
    expect(errorOf(res).message).toBe(rentalShareMessage(3));
    viewOf(await book(plain.slug, body(id, { count: 3 })));
    expect(await freeOf(free(plain.slug, id))).toEqual([2, 2]);
    // A rental's only item can be booked.
    viewOf(await book(plain.slug, body(await rental(plain.id, {}, 1))));
  });

  it('answers more items than there are with what is free, not how many it has', async () => {
    const id = await rental(plain.id);
    viewOf(await book(plain.slug, body(id)));
    const res = await book(plain.slug, body(id, { count: 200 }));
    expect(res.status).toBe(409);
    expect(errorOf(res).message).toBe(rentalFreeMessage(3, 200));
  });

  it('refuses dates too far ahead, even past the year 9999, and more than 500 guests', async () => {
    const id = await rental(plain.id, { guestsPerUnit: 20 }, 60);
    for (const date of [ahead(800), '9999-12-31']) {
      const read = await free(plain.slug, id, { date, length: '1' });
      expect(read.status).toBe(400);
      expect(errorOf(read).message).toBe(RENTAL_TOO_FAR_AHEAD);
      expect((await book(plain.slug, body(id, { date }))).status).toBe(400);
    }
    expect((await book(plain.slug, body(id, { count: 30, guests: 501 }))).status).toBe(400);
    viewOf(await book(plain.slug, body(id, { count: 30, guests: 500 })));
  });
});

describe('booking with a deposit', () => {
  it('holds the items while the guest pays, with a checkout for the deposit', async () => {
    const id = await rental(paid.id, { depositPercent: 30 });
    const view = viewOf(await book(paid.slug, body(id, { count: 2, returnTo: 'embed' })));
    // 2 scooters × 2 days × ₱500 = ₱2,000; 30% is ₱600.
    expect(view).toMatchObject({ status: 'PENDING', deposit: { amount: 60000, paid: false } });
    const checkout = gateway.checkouts.find((c) => c.url === view.deposit?.payUrl);
    expect(checkout?.request).toMatchObject({ amount: 60000, referenceNumber: view.reference });
    expect(checkout?.request.successUrl).toContain(`/embed/b/${paid.slug}/bookings/`);
    const saved = await db.booking.findFirstOrThrow({
      where: { rentalServiceId: id },
      include: { payments: true },
    });
    expect(await db.rentalHold.count({ where: { bookingId: saved.id } })).toBe(2);
    expect(saved.payments).toMatchObject([{ status: 'PENDING', amount: 60000 }]);
  });

  it('is refused, with nothing held, where deposits cannot be paid', async () => {
    const id = await rental(plain.id, { depositPercent: 30 });
    const res = await book(plain.slug, body(id));
    expect(res.status).toBe(409);
    expect(errorOf(res).message).toBe(DEPOSIT_UNAVAILABLE_MESSAGE);
    expect(await db.booking.count({ where: { rentalServiceId: id } })).toBe(0);
  });

  it('lets unpaid holds take at most half of the items for a time', async () => {
    const id = await rental(paid.id, { depositPercent: 30 });
    viewOf(await book(paid.slug, body(id, { count: 1 })));
    expect(await freeOf(free(paid.slug, id))).toEqual([3, 1]);
    const opened = gateway.checkouts.length;
    const res = await book(paid.slug, body(id, { count: 2 }));
    expect(res.status).toBe(409);
    expect(errorOf(res).message).toBe(rentalOnlineMessage(1));
    // Refused before a checkout opened.
    expect(gateway.checkouts.length).toBe(opened);
    // Another time is not affected.
    viewOf(await book(paid.slug, body(id, { count: 2, date: ahead(20) })));
  });

  it('gives the last item to one of several guests at once, closing the others’ checkouts', async () => {
    const id = await rental(paid.id, { depositPercent: 30 }, 1);
    const results = await Promise.all(Array.from({ length: 4 }, () => book(paid.slug, body(id))));
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409, 409]);
    expect(await db.booking.count({ where: { rentalServiceId: id } })).toBe(1);
    const { name } = await db.service.findUniqueOrThrow({ where: { id } });
    const own = gateway.checkouts.filter((c) => c.request.name.includes(name));
    expect(own.filter((c) => c.status === 'active')).toHaveLength(1);
  });

  it('answers the same request sent twice at once with one booking', async () => {
    const id = await rental(paid.id, { depositPercent: 30 }, 1);
    const payload = body(id);
    const results = await Promise.all([1, 2, 3].map(() => book(paid.slug, payload)));
    for (const res of results) expect([200, 201], JSON.stringify(res.body)).toContain(res.status);
    const references = results.map(
      (res) => guestBookingResponseSchema.parse(res.body).booking.reference,
    );
    expect(new Set(references).size).toBe(1);
    expect(await db.booking.count({ where: { rentalServiceId: id } })).toBe(1);
  });

  it('lets a guest have two unpaid bookings at a business, by phone or inbox', async () => {
    const [a, b, c] = await Promise.all(
      [1, 2, 3].map(() => rental(paid.id, { depositPercent: 30 })),
    );
    const phoneOnly = { name: 'Ana Reyes', phone: nextPhone() };
    // Three rentals at once: their own locks do not meet, the business's does.
    const results = await Promise.all(
      [a, b, c].map((id) => book(paid.slug, body(id!, { guest: phoneOnly }))),
    );
    expect(results.map((r) => r.status).sort()).toEqual([201, 201, 409]);
    const refused = results.find((r) => r.status === 409)!;
    expect(errorOf(refused).message).toBe(UNPAID_RENTALS_MESSAGE);

    const inbox = `unpaid${short}@gmail.com`;
    const other = (email: string) => ({ name: 'Ben Cruz', phone: nextPhone(), email });
    viewOf(await book(paid.slug, body(a!, { date: ahead(40), guest: other(inbox) })));
    viewOf(
      await book(
        paid.slug,
        body(b!, { date: ahead(40), guest: other(`un.paid${short}+1@gmail.com`) }),
      ),
    );
    const third = body(c!, { date: ahead(40), guest: other(inbox) });
    expect(errorOf(await book(paid.slug, third)).message).toBe(UNPAID_RENTALS_MESSAGE);

    // Paid: the guest may book again.
    const first = await db.booking.findFirstOrThrow({ where: { guestEmail: inbox } });
    await db.booking.update({
      where: { id: first.id },
      data: { status: 'CONFIRMED', holdExpiresAt: null },
    });
    viewOf(await book(paid.slug, third));
  });

  it('lets one connection have five unpaid bookings at a business', async () => {
    const id = await rental(paid.id, { depositPercent: 30 });
    const ip = nextClientIp();
    const payloads = Array.from({ length: 6 }, (_, i) => body(id, { date: ahead(50 + i * 3) }));
    const results = await Promise.all(payloads.map((p) => book(paid.slug, p, ip)));
    expect(results.map((r) => r.status).sort()).toEqual([201, 201, 201, 201, 201, 409]);
    const last = results.findIndex((r) => r.status === 409);
    expect(errorOf(results[last]!).message).toBe(CONNECTION_HOLDS_MESSAGE);
    // A repeated request still gets its booking, and other connections are not affected.
    const made = results.findIndex((r) => r.status === 201);
    expect((await book(paid.slug, payloads[made]!, ip)).status).toBe(200);
    viewOf(await book(paid.slug, payloads[last]!));
  });

  it('makes a guest whose hold ended unpaid wait before holding the same time again', async () => {
    const id = await rental(paid.id, { depositPercent: 30 });
    const guest = { name: 'Ana Reyes', phone: nextPhone() };
    viewOf(await book(paid.slug, body(id, { guest })));
    const { id: bookingId } = await db.booking.findFirstOrThrow({ where: { rentalServiceId: id } });
    await db.booking.update({
      where: { id: bookingId },
      data: {
        status: 'EXPIRED',
        holdExpiresAt: null,
        statusChanges: { create: { fromStatus: 'PENDING', toStatus: 'EXPIRED' } },
      },
    });
    const res = await book(paid.slug, body(id, { guest }));
    expect(res.status).toBe(409);
    expect(errorOf(res).message).toBe(RENTAL_COOLDOWN_MESSAGE);
    viewOf(await book(paid.slug, body(id, { guest, date: ahead(30) })));
  });
});
