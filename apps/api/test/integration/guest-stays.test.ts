import { createHmac, randomUUID } from 'node:crypto';
import { createCredentialUser } from '@agova/auth';
import { depositFor, priceStay } from '@agova/booking';
import { paymentKeysKey, sealSecret } from '@agova/payments';
import {
  createAccommodationRequestSchema,
  EMPTY_LISTING_DETAILS,
  errorResponseSchema,
  guestBookingResponseSchema,
  publicCatalogResponseSchema,
  publicStayNightsResponseSchema,
  SERVICES_PER_ORGANIZATION_MAX,
} from '@agova/validation';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  cancelBooking,
  DEPOSIT_UNAVAILABLE_MESSAGE,
  RENTAL_COOLDOWN_MESSAGE,
} from '../../src/bookings/bookings';
import { createRentalOutage } from '../../src/bookings/rental-outages';
import { UNPAID_RENTALS_MESSAGE } from '../../src/bookings/rentals';
import {
  HOUSE_NOT_FREE,
  STAY_HELD,
  STAY_NOT_ONLINE,
  STAY_TOO_FAR_AHEAD,
  STAY_PRICE_CHANGED,
  STAY_TAKEN,
  stayFreeMessage,
} from '../../src/bookings/stays';
import { createAccommodation } from '../../src/catalog/accommodation';
import { addHouseRoom, removeHouseRoom } from '../../src/catalog/house-rooms';
import { createOrganization } from '../../src/organizations/service';
import { secretKeyContext, webhookSecretContext } from '../../src/payments/gateway';
import { LATE_STAY_REASON } from '../../src/payments/settle';
import { CONNECTION_HOLDS_MESSAGE } from '../../src/public/connection-holds';
import { buildTestApp, nextClientIp, TEST_PAYMENT_KEYS_SECRET, WEB_ORIGIN } from '../helpers';
import { integrationDb } from './db';

// Guests booking rooms and houses online, with the deposit (ADR-0022 decisions 10 and 11), against
// real PostgreSQL and a stand-in for PayMongo. Allocation itself is in stays.test.ts.
//   paid: PayMongo connected.   plain: nothing connected.

const db = integrationDb();
const built = buildTestApp({ db });
const { app, gateway, emails } = built;
const keysKey = paymentKeysKey(TEST_PAYMENT_KEYS_SECRET);
const tag = randomUUID();
const short = tag.slice(0, 8);
const WEBHOOK_SECRET = `whsk_${short}`;
const SECRET_KEY = `sk_test_${short}secretkey`;
const orgIds: string[] = [];
const ownerEmail = `guest-stays-${tag}@example.test`;

let ownerId: string;
let paid: { id: string; slug: string };
let plain: { id: string; slug: string };

async function org(prefix: string, connected: boolean) {
  const slug = `${prefix}-${short}`;
  const { id } = await createOrganization(db, {
    name: `Guest stays ${prefix} ${tag}`,
    timezone: 'Asia/Manila',
    currency: 'PHP',
    slug,
    ownerUserId: ownerId,
  });
  orgIds.push(id);
  await db.organization.update({
    where: { id },
    data: { plan: 'WEBSITE', serviceLimit: SERVICES_PER_ORGANIZATION_MAX },
  });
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
        webhookSecretCiphertext: sealSecret(keysKey, WEBHOOK_SECRET, webhookSecretContext(id)),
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
  paid = await org('gs', true);
  plain = await org('gn', false);
});

afterAll(async () => {
  await db.payment.deleteMany({ where: { organizationId: { in: orgIds } } });
  await db.booking.deleteMany({ where: { organizationId: { in: orgIds } } });
  await db.rentalOutage.deleteMany({ where: { organizationId: { in: orgIds } } });
  await db.organization.deleteMany({ where: { id: { in: orgIds } } });
  await db.user.deleteMany({ where: { email: ownerEmail } });
  await db.$disconnect();
});

/** A published Garden room of the boards: 2 rooms at ₱3,000 a night, no deposit. */
async function room(orgId: string, extra: object = {}, publish = true): Promise<string> {
  const { id } = await createAccommodation(
    db,
    orgId,
    createAccommodationRequestSchema.parse({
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
      depositPercent: null,
      refundDays: 14,
      ...extra,
    }),
  );
  if (publish) await db.service.update({ where: { id }, data: { status: 'PUBLISHED' } });
  return id;
}

/** A house made of rooms of its own, one of each. */
async function houseOf(orgId: string, rooms: number, extra: object = {}) {
  const id = await room(orgId, { roomCount: 1, guestsPerRoom: 8, adultsIncluded: 6, ...extra });
  const roomIds: string[] = [];
  for (let i = 0; i < rooms; i++) {
    const roomId = await room(orgId, { roomCount: 1, ...extra });
    await addHouseRoom(db, orgId, id, roomId);
    roomIds.push(roomId);
  }
  return { id, roomIds };
}

/** A local date in Asia/Manila `days` from today. */
const ahead = (days: number) =>
  new Date(Date.now() + 8 * 3_600_000 + days * 86_400_000).toISOString().slice(0, 10);
const asDate = (date: string) => new Date(`${date}T00:00:00Z`);

let phone = 0;
const nextPhone = () => `+63918${String(1000000 + ++phone)}`;

const body = (serviceId: string, from = 10, to = 12, extra: object = {}) => ({
  idempotencyKey: randomUUID(),
  serviceId,
  checkIn: ahead(from),
  checkOut: ahead(to),
  adults: 2,
  children: 0,
  guest: { name: 'Grace Lim', phone: nextPhone() },
  ...extra,
});

/** Sends the booking with what the guest's page shows for it, as the form does. */
async function book(slug: string, payload: ReturnType<typeof body>, ip = nextClientIp()) {
  const { shown, ...rest } = { shown: undefined as object | undefined, ...payload };
  return request(app)
    .post(`/api/v1/public/organizations/${slug}/bookings/stays`)
    .set('origin', WEB_ORIGIN)
    .set('x-forwarded-for', ip)
    .send({ ...rest, shown: shown ?? (await shownFor(payload)) });
}
async function shownFor({ serviceId, checkIn, checkOut, adults }: ReturnType<typeof body>) {
  const row = await db.service.findUniqueOrThrow({
    where: { id: serviceId },
    include: { seasons: true },
  });
  const config = {
    name: row.name,
    roomCount: 1,
    guestsPerRoom: row.guestsPerUnit!,
    adultsIncluded: row.adultsIncluded!,
    extraAdultFee: row.extraAdultFee!,
    nightlyPrice: row.nightlyPrice!,
    minNights: row.minNights!,
    seasons: row.seasons.map((s) => ({
      ...s,
      firstNight: s.firstNight.toISOString().slice(0, 10),
      lastNight: s.lastNight.toISOString().slice(0, 10),
    })),
  };
  const quote = priceStay(config, { checkIn, checkOut, adults, children: 0, rooms: 1 });
  const total = quote.ok ? quote.price.totalAmount : 0;
  const depositAmount = depositFor(total, row.depositPercent);
  return {
    totalAmount: total,
    depositAmount,
    refundDays: row.depositPercent === null ? null : row.refundDays,
  };
}

const nightsOf = (slug: string, serviceId: string, from: number | string, to: number | string) =>
  request(app)
    .get(`/api/v1/public/organizations/${slug}/accommodation/${serviceId}/nights`)
    .set('x-forwarded-for', nextClientIp())
    .query({
      from: typeof from === 'string' ? from : ahead(from),
      to: typeof to === 'string' ? to : ahead(to),
    });
async function states(slug: string, serviceId: string, from: number, to: number) {
  const res = await nightsOf(slug, serviceId, from, to);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return publicStayNightsResponseSchema.parse(res.body).nights.map((n) => n.state);
}

const errorOf = (res: request.Response) => errorResponseSchema.parse(res.body).error;
const viewOf = (res: request.Response) => {
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return guestBookingResponseSchema.parse(res.body).booking;
};
const rowOf = (reference: string) =>
  db.booking.findUniqueOrThrow({
    where: { reference },
    include: { payments: true, statusChanges: { orderBy: { createdAt: 'asc' } } },
  });
/** Ends an unpaid hold as the sweep does. */
const expire = (id: string) =>
  db.booking.update({
    where: { id },
    data: {
      status: 'EXPIRED',
      holdExpiresAt: null,
      statusChanges: { create: { fromStatus: 'PENDING', toStatus: 'EXPIRED' } },
    },
  });
const closeNight = (organizationId: string, serviceId: string, day: number) =>
  db.serviceClosedDate.create({
    data: { organizationId, serviceId, date: asDate(ahead(day)) },
  });

describe('the public catalog', () => {
  const catalogOf = async (slug: string) => {
    const res = await request(app).get(`/api/v1/public/organizations/${slug}`);
    expect(res.status).toBe(200);
    return { text: JSON.stringify(res.body), ...publicCatalogResponseSchema.parse(res.body) };
  };

  it('lists published rooms with their season prices, but not what staff call them', async () => {
    const id = await room(plain.id);
    const draft = await room(plain.id, {}, false);
    const deposit = await room(plain.id, { depositPercent: 50 });
    const season = (name: string, from: number, to: number, nightlyPrice: number) => ({
      organizationId: plain.id,
      serviceId: id,
      name,
      firstNight: asDate(ahead(from)),
      lastNight: asDate(ahead(to)),
      nightlyPrice,
    });
    await db.serviceSeason.createMany({
      data: [season('Rich tourists', 20, 30, 450000), season('Last month', -30, -2, 400000)],
    });
    const { text, accommodation, services, rentals } = await catalogOf(plain.slug);
    expect(accommodation.find((s) => s.id === id)).toMatchObject({
      roomCount: 2,
      guestsPerRoom: 3,
      nightlyPrice: 300000,
      seasons: [{ firstNight: ahead(20), lastNight: ahead(30), nightlyPrice: 450000 }],
      house: null,
      rooms: [],
      bookableOnline: true,
    });
    expect(text).not.toMatch(/Rich tourists|Last month/);
    expect(accommodation.map((s) => s.id)).not.toContain(draft);
    expect([...services, ...rentals].map((s) => s.id)).not.toContain(id);
    // Its deposit cannot be paid online here.
    expect(accommodation.find((s) => s.id === deposit)?.bookableOnline).toBe(false);
  });

  it('links a house with its published rooms only, and never another business’s', async () => {
    const { id, roomIds } = await houseOf(paid.id, 2);
    await db.service.update({ where: { id: roomIds[1]! }, data: { status: 'DRAFT' } });
    const { accommodation } = await catalogOf(paid.slug);
    expect(accommodation.find((s) => s.id === id)?.rooms.map((r) => r.id)).toEqual([roomIds[0]]);
    expect(accommodation.find((s) => s.id === roomIds[0])?.house?.id).toBe(id);
    expect((await catalogOf(plain.slug)).accommodation.map((s) => s.id)).not.toContain(id);
  });
});

describe('the nights guests see', () => {
  it('say free, one left or taken, and never why', async () => {
    const id = await room(plain.id);
    viewOf(await book(plain.slug, body(id, 10, 12)));
    viewOf(await book(plain.slug, body(id, 11, 12)));
    await closeNight(plain.id, id, 13);
    const out = await createRentalOutage(db, { id: plain.id, timezone: 'Asia/Manila' }, id, {
      idempotencyKey: randomUUID(),
      count: 2,
      startDate: ahead(14),
      lastDate: ahead(14),
      note: 'Private: broken aircon',
    });
    expect('outage' in out).toBe(true);
    expect(await states(plain.slug, id, 9, 15)).toEqual([
      'FREE',
      'LAST',
      'TAKEN',
      'FREE',
      'TAKEN',
      'TAKEN',
      'FREE',
    ]);
    expect((await states(plain.slug, id, -1, 0))[0]).toBe('TAKEN');
    const res = await nightsOf(plain.slug, id, 9, 15);
    expect(JSON.stringify(res.body)).not.toMatch(/aircon|closed|out of use/i);
  });

  it('show a house taken by one of its rooms, and a room by its house', async () => {
    const { id, roomIds } = await houseOf(paid.id, 2, { depositPercent: 50 });
    viewOf(await book(paid.slug, body(roomIds[0]!, 10, 11)));
    viewOf(await book(paid.slug, body(id, 11, 12)));
    expect(await states(paid.slug, id, 10, 12)).toEqual(['TAKEN', 'TAKEN', 'FREE']);
    expect(await states(paid.slug, roomIds[1]!, 10, 12)).toEqual(['FREE', 'TAKEN', 'FREE']);
  });

  it('are refused for too long a range, too far ahead, and another business’s listing', async () => {
    const id = await room(plain.id);
    expect((await nightsOf(plain.slug, id, 0, 100)).status).toBe(400);
    expect((await nightsOf(plain.slug, id, 0, 99)).status).toBe(200);
    expect((await nightsOf(plain.slug, id, 5, 4)).status).toBe(400);
    const far = await nightsOf(plain.slug, id, '9999-12-30', '9999-12-31');
    expect(far.status).toBe(400);
    expect(errorOf(far).message).toBe(STAY_TOO_FAR_AHEAD);
    expect((await nightsOf(paid.slug, id, 1, 2)).status).toBe(404);
    const draft = await room(plain.id, {}, false);
    expect((await nightsOf(plain.slug, draft, 1, 2)).status).toBe(404);
    expect((await nightsOf(plain.slug, 'nope', 1, 2)).status).toBe(404);
  });
});

describe('booking without a deposit', () => {
  it('confirms at once and emails the guest, without the season’s name', async () => {
    const id = await room(plain.id);
    await db.serviceSeason.create({
      data: {
        organizationId: plain.id,
        serviceId: id,
        name: 'Rich tourists',
        firstNight: asDate(ahead(11)),
        lastNight: asDate(ahead(11)),
        nightlyPrice: 450000,
      },
    });
    const email = `grace-${short}@example.test`;
    const payload = body(id, 10, 12, {
      adults: 2,
      children: 1,
      guest: { name: 'Grace Lim', phone: nextPhone(), email },
    });
    const res = await book(plain.slug, payload);
    const view = viewOf(res);
    expect(view).toMatchObject({
      status: 'CONFIRMED',
      adults: 2,
      children: 1,
      deposit: null,
      rental: null,
      toPayAmount: 750000,
      stay: { rooms: 1, checkIn: ahead(10), checkOut: ahead(12), nights: 2, refundDays: null },
    });
    expect(JSON.stringify(res.body)).not.toContain('Rich tourists');
    expect(await rowOf(view.reference)).toMatchObject({ source: 'ONLINE', createdById: null });
    const sent = () => emails.sent.find((m) => m.to === email)?.text;
    await expect.poll(sent).toContain('Corong-Corong, El Nido');
    expect(sent()).not.toContain('Rich tourists');

    // The same request again is the same booking; a different one with its key is refused.
    const again = await book(plain.slug, payload);
    expect(again.status).toBe(200);
    expect(guestBookingResponseSchema.parse(again.body).booking.reference).toBe(view.reference);
    expect((await book(plain.slug, { ...payload, adults: 1 })).status).toBe(409);
  });

  it('takes nothing only staff may set, nor more than one room', async () => {
    const id = await room(plain.id);
    for (const extra of [
      { source: 'WALK_IN' },
      { priceOverride: { amount: 0, reason: 'free' } },
      { depositAmount: 0 },
      { rooms: 2 },
    ]) {
      expect((await book(plain.slug, body(id, 10, 12, extra))).status).toBe(400);
    }
    expect(await db.booking.count({ where: { rentalServiceId: id } })).toBe(0);
  });

  it('refuses nights that cannot be booked, with the reason', async () => {
    const id = await room(plain.id, { roomCount: 1, minNights: 2 });
    const refused = async (from: number, to: number, extra: object = {}) => {
      const res = await book(plain.slug, body(id, from, to, extra));
      expect([400, 409]).toContain(res.status);
      return errorOf(res).message;
    };
    await refused(10, 11);
    await refused(-1, 2);
    await refused(10, 41);
    await refused(800, 802);
    await refused(10, 12, { adults: 3, children: 1 });
    await closeNight(plain.id, id, 15);
    expect(await refused(14, 16)).toBe(STAY_TAKEN);
    viewOf(await book(plain.slug, body(id, 20, 22)));
    expect(await refused(21, 23)).toBe(stayFreeMessage(0, 1));
    // The day a guest leaves, the next one arrives. 30 nights is the most.
    viewOf(await book(plain.slug, body(id, 22, 52)));
    const far = await book(
      plain.slug,
      body(id, 0, 0, { checkIn: '9999-12-30', checkOut: '9999-12-31' }),
    );
    expect(far.status).toBeLessThan(500);
    expect(far.status).toBeGreaterThanOrEqual(400);
  });

  it('does not know another business’s room, or an unpublished one', async () => {
    const other = await room(paid.id);
    const draft = await room(plain.id, {}, false);
    expect((await book(plain.slug, body(other))).status).toBe(404);
    expect((await book(plain.slug, body(draft))).status).toBe(404);
    expect(await db.booking.count({ where: { rentalServiceId: { in: [other, draft] } } })).toBe(0);
  });

  it('never sells a house and its room for one night, booked at the same moment', async () => {
    const { id, roomIds } = await houseOf(paid.id, 2, { depositPercent: 50 });
    const results = await Promise.all(
      [id, roomIds[0]!, roomIds[1]!, id].map((s) => book(paid.slug, body(s))),
    );
    const made = results.map((r) => r.status === 201);
    const house = Number(made[0]) + Number(made[3]);
    const rooms = Number(made[1]) + Number(made[2]);
    expect(house * rooms).toBe(0);
    expect(house).toBeLessThanOrEqual(1);
    expect(house + rooms).toBeGreaterThan(0);
    for (const r of results) expect([201, 409]).toContain(r.status);
    if (house === 0) {
      const res = await book(paid.slug, body(id));
      expect(errorOf(res).message).toBe(HOUSE_NOT_FREE);
    }
  });
});

describe('booking with a deposit', () => {
  const half = { depositPercent: 50 };

  it('holds the room while the guest pays, and keeps the refund terms', async () => {
    const id = await room(paid.id, half);
    const view = viewOf(await book(paid.slug, body(id, 10, 12, { returnTo: 'embed' })));
    expect(view).toMatchObject({
      status: 'PENDING',
      deposit: { amount: 300000, paid: false },
      stay: { refundDays: 14 },
    });
    const checkout = gateway.checkouts.find((c) => c.url === view.deposit?.payUrl);
    expect(checkout?.request).toMatchObject({ amount: 300000, referenceNumber: view.reference });
    expect(checkout?.request.successUrl).toContain(`/embed/b/${paid.slug}/bookings/`);
    const saved = await rowOf(view.reference);
    expect(saved.payments).toMatchObject([{ status: 'PENDING', amount: 300000 }]);
    expect(await db.rentalHold.count({ where: { bookingId: saved.id } })).toBe(1);
    // Later terms are for later bookings.
    await db.service.update({ where: { id }, data: { refundDays: 3 } });
    expect((await rowOf(view.reference)).refundDays).toBe(14);
  });

  it('is refused when the price or the refund terms are not what the page showed', async () => {
    const id = await room(paid.id, half);
    const payload = body(id);
    const shown = { totalAmount: 600000, depositAmount: 300000, refundDays: 14 };
    const opened = gateway.checkouts.length;
    await db.service.update({ where: { id }, data: { refundDays: 60 } });
    const terms = await book(paid.slug, { ...payload, shown } as never);
    expect(terms.status).toBe(409);
    expect(errorOf(terms).message).toBe(STAY_PRICE_CHANGED);
    await db.service.update({ where: { id }, data: { refundDays: 14, nightlyPrice: 310000 } });
    expect((await book(paid.slug, { ...payload, shown } as never)).status).toBe(409);
    expect(gateway.checkouts.length).toBe(opened);
    // What the page showed never sets the price.
    await db.service.update({ where: { id }, data: { nightlyPrice: 300000 } });
    const cheap = { totalAmount: 100, depositAmount: 50, refundDays: 14 };
    expect((await book(paid.slug, { ...payload, shown: cheap } as never)).status).toBe(409);
    expect(viewOf(await book(paid.slug, { ...payload, shown } as never)).deposit?.amount).toBe(
      300000,
    );
  });

  it('is needed for an entire house, and for a listing made of rooms', async () => {
    const details = { ...EMPTY_LISTING_DETAILS, placeType: 'HOUSE' };
    const alone = await room(paid.id, { roomCount: 1, details });
    const { id: linked, roomIds } = await houseOf(paid.id, 1);
    const withDeposit = await room(paid.id, { ...half, roomCount: 1, details });
    const res = await request(app).get(`/api/v1/public/organizations/${paid.slug}`);
    const { accommodation } = publicCatalogResponseSchema.parse(res.body);
    const online = (id: string) => accommodation.find((s) => s.id === id)?.bookableOnline;
    expect([alone, linked, withDeposit, roomIds[0]!].map(online)).toEqual([
      false,
      false,
      true,
      true,
    ]);
    for (const id of [alone, linked]) {
      const refused = await book(paid.slug, body(id));
      expect(refused.status).toBe(409);
      expect(errorOf(refused).message).toBe(STAY_NOT_ONLINE);
      expect(await db.booking.count({ where: { rentalServiceId: id } })).toBe(0);
    }
    viewOf(await book(paid.slug, body(withDeposit)));
    viewOf(await book(paid.slug, body(roomIds[0]!)));
  });

  it('is refused, with nothing held, where deposits cannot be paid', async () => {
    const id = await room(plain.id, half);
    const res = await book(plain.slug, body(id));
    expect(res.status).toBe(409);
    expect(errorOf(res).message).toBe(DEPOSIT_UNAVAILABLE_MESSAGE);
    expect(await db.booking.count({ where: { rentalServiceId: id } })).toBe(0);
  });

  it('lets unpaid holds take at most half of the rooms on a night', async () => {
    const id = await room(paid.id, half);
    const first = viewOf(await book(paid.slug, body(id)));
    expect(await states(paid.slug, id, 9, 12)).toEqual(['FREE', 'HELD', 'HELD', 'FREE']);
    const opened = gateway.checkouts.length;
    const res = await book(paid.slug, body(id, 11, 13));
    expect(res.status).toBe(409);
    expect(errorOf(res).message).toBe(STAY_HELD);
    // Refused before a checkout opened.
    expect(gateway.checkouts.length).toBe(opened);
    // Paid, it no longer counts: the last room is open.
    const { id: bookingId } = await rowOf(first.reference);
    await db.booking.update({
      where: { id: bookingId },
      data: { status: 'CONFIRMED', holdExpiresAt: null },
    });
    expect(await states(paid.slug, id, 10, 11)).toEqual(['LAST', 'LAST']);
    viewOf(await book(paid.slug, body(id, 11, 13)));
  });

  it('gives the last room to one of several guests, closing the others’ checkouts', async () => {
    const id = await room(paid.id, { ...half, roomCount: 1 });
    const results = await Promise.all(Array.from({ length: 4 }, () => book(paid.slug, body(id))));
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409, 409]);
    const { name } = await db.service.findUniqueOrThrow({ where: { id } });
    const own = gateway.checkouts.filter((c) => c.request.name.includes(name));
    expect(own.filter((c) => c.status === 'active')).toHaveLength(1);
  });

  it('answers the same request sent at once with one booking', async () => {
    const id = await room(paid.id, { ...half, roomCount: 1 });
    const payload = body(id);
    const results = await Promise.all([1, 2, 3].map(() => book(paid.slug, payload)));
    for (const res of results) expect([200, 201], JSON.stringify(res.body)).toContain(res.status);
    const references = results.map(
      (res) => guestBookingResponseSchema.parse(res.body).booking.reference,
    );
    expect(new Set(references).size).toBe(1);
  });

  it('lets a guest have two unpaid bookings, and a connection five', async () => {
    const ids = await Promise.all([1, 2, 3].map(() => room(paid.id, half)));
    const guest = { name: 'Grace Lim', phone: nextPhone() };
    const three = await Promise.all(ids.map((id) => book(paid.slug, body(id, 10, 12, { guest }))));
    expect(three.map((r) => r.status).sort()).toEqual([201, 201, 409]);
    expect(errorOf(three.find((r) => r.status === 409)!).message).toBe(UNPAID_RENTALS_MESSAGE);

    const ip = nextClientIp();
    const six = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        book(paid.slug, body(ids[0]!, 50 + i * 3, 51 + i * 3), ip),
      ),
    );
    expect(six.map((r) => r.status).sort()).toEqual([201, 201, 201, 201, 201, 409]);
    expect(errorOf(six.find((r) => r.status === 409)!).message).toBe(CONNECTION_HOLDS_MESSAGE);
  });

  it('makes a guest whose hold ended unpaid wait, for the house and its rooms alike', async () => {
    const { id, roomIds } = await houseOf(paid.id, 2, half);
    const guest = { name: 'Grace Lim', phone: nextPhone() };
    const view = viewOf(await book(paid.slug, body(id, 10, 12, { guest })));
    expect(await states(paid.slug, roomIds[0]!, 10, 10)).toEqual(['TAKEN']);
    await expire((await rowOf(view.reference)).id);
    expect(await states(paid.slug, roomIds[0]!, 10, 10)).toEqual(['FREE']);
    for (const serviceId of [id, roomIds[0]!]) {
      const res = await book(paid.slug, body(serviceId, 11, 13, { guest }));
      expect(errorOf(res).message).toBe(RENTAL_COOLDOWN_MESSAGE);
    }
    viewOf(await book(paid.slug, body(id, 30, 31, { guest })));
    viewOf(await book(paid.slug, body(roomIds[0]!)));
  });
});

describe('a paid deposit', () => {
  const half = { depositPercent: 50, roomCount: 1 };
  async function pay(reference: string) {
    const { payments } = await rowOf(reference);
    const event = JSON.stringify({
      data: {
        id: `evt_${randomUUID()}`,
        type: 'event',
        attributes: {
          type: 'checkout_session.payment.paid',
          livemode: false,
          data: {
            id: payments[0]!.providerReference,
            type: 'checkout_session',
            attributes: {
              metadata: {},
              payments: [
                {
                  id: `pay_${randomUUID()}`,
                  type: 'payment',
                  attributes: {
                    amount: payments[0]!.amount,
                    currency: 'PHP',
                    status: 'paid',
                    paid_at: 1765000000,
                    source: { type: 'gcash' },
                  },
                },
              ],
            },
          },
        },
      },
    });
    const res = await request(app)
      .post(`/api/v1/webhooks/paymongo/${paid.id}`)
      .set('content-type', 'application/json')
      .set('paymongo-signature', createHmac('sha256', WEBHOOK_SECRET).update(event).digest('hex'))
      .send(event);
    expect(res.status).toBe(200);
    return rowOf(reference);
  }
  const holds = (bookingId: string) => db.rentalHold.count({ where: { bookingId } });

  it('confirms the stay and emails the guest when it is returned', async () => {
    const email = `paid-${short}@example.test`;
    const guest = { name: 'Grace Lim', phone: nextPhone(), email };
    const id = await room(paid.id, half);
    const view = viewOf(await book(paid.slug, body(id, 40, 42, { guest })));
    expect((await pay(view.reference)).status).toBe('CONFIRMED');
    const sent = () => emails.sent.find((m) => m.to === email)?.text;
    await expect.poll(sent).toContain('to get the whole deposit back');
    expect(sent()).toContain('To pay at check-in');
  });

  /** A booking whose hold ended, then `between`, then its payment. */
  async function late(serviceId: string, between: () => Promise<unknown> = async () => {}) {
    const view = viewOf(await book(paid.slug, body(serviceId)));
    await expire((await rowOf(view.reference)).id);
    await between();
    return pay(view.reference);
  }

  it('that comes late takes the room again when it is still free', async () => {
    const saved = await late(await room(paid.id, half));
    expect(saved.status).toBe('CONFIRMED');
    expect(saved.statusChanges.at(-1)?.reason).toBe(LATE_STAY_REASON);
    expect(await holds(saved.id)).toBe(1);
  });

  it('that comes late is owed back when the room cannot be had', async () => {
    const taken = await room(paid.id, half);
    const closed = await room(paid.id, half);
    const hidden = await room(paid.id, half);
    const { id: house, roomIds } = await houseOf(paid.id, 2, half);
    const cases = [
      await late(taken, () => book(paid.slug, body(taken)).then(viewOf)),
      await late(closed, () => closeNight(paid.id, closed, 11)),
      await late(hidden, () =>
        db.service.update({ where: { id: hidden }, data: { status: 'DRAFT' } }),
      ),
      // The house sold had two rooms.
      await late(house, () => removeHouseRoom(db, paid.id, house, roomIds[1]!)),
    ];
    for (const saved of cases) {
      expect(saved.status).toBe('EXPIRED');
      expect(saved.payments[0]?.status).toBe('SUCCEEDED');
      expect(await holds(saved.id)).toBe(0);
    }
  });

  it('that comes late takes a house again, with every room', async () => {
    const { id } = await houseOf(paid.id, 2, half);
    const saved = await late(id);
    expect(saved.status).toBe('CONFIRMED');
    expect(await holds(saved.id)).toBe(2);
  });

  it('stays recorded when staff cancel, and the room is free again', async () => {
    const id = await room(paid.id, half);
    const view = viewOf(await book(paid.slug, body(id)));
    const { id: bookingId } = await pay(view.reference);
    await cancelBooking(
      db,
      { id: paid.id, timezone: 'Asia/Manila', currency: 'PHP' },
      ownerId,
      bookingId,
      'Guest asked',
    );
    expect(await states(paid.slug, id, 10, 10)).toEqual(['FREE']);
  });
});
