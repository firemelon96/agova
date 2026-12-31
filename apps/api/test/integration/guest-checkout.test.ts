import { randomUUID } from 'node:crypto';
import { createCredentialUser } from '@agova/auth';
import { paymentKeysKey, sealSecret } from '@agova/payments';
import {
  BOOKING_HOLD_MINUTES,
  errorResponseSchema,
  guestBookingResponseSchema,
  publicCatalogResponseSchema,
  publicDeparturesResponseSchema,
} from '@agova/validation';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  cancelBooking,
  createBooking,
  DEPOSIT_UNAVAILABLE_MESSAGE,
  HOLD_COOLDOWN_MESSAGE,
  holdLimitMessage,
  phoneKey,
  PRICE_CHANGED_MESSAGE,
} from '../../src/bookings/bookings';
import { createOrganization, setOrganizationPlan } from '../../src/organizations/service';
import {
  CHECKOUT_REFUSED_MESSAGE,
  CHECKOUT_UNAVAILABLE_MESSAGE,
} from '../../src/payments/checkout';
import { secretKeyContext } from '../../src/payments/gateway';
import { findPublicOrganization } from '../../src/public/catalog';
import { buildTestApp, nextClientIp, TEST_PAYMENT_KEYS_SECRET, WEB_ORIGIN } from '../helpers';
import { integrationDb } from './db';

// Guest deposits through the organization's PayMongo account (ADR-0005 part 4) against real
// PostgreSQL, with a stand-in for PayMongo. Confirmation by webhook is part 5.
const db = integrationDb();
const built = buildTestApp({ db });
const { app, gateway, emails } = built;
const keysKey = paymentKeysKey(TEST_PAYMENT_KEYS_SECRET);
const tag = randomUUID();
const short = tag.slice(0, 8);
const DAY = 86400000;
const userEmails: string[] = [];
const orgIds: string[] = [];
const SECRET_KEY = `sk_test_${short}secretkey`;

let ownerId: string;
/** PHP, PayMongo connected. */
let paid: { id: string; slug: string };
/** PHP, nothing connected. */
let unconnected: { id: string; slug: string };
/** USD, PayMongo connected: PayMongo takes pesos only. */
let dollars: { id: string; slug: string };

async function org(prefix: string, { currency = 'PHP', connected = true } = {}) {
  const slug = `${prefix}-${short}`;
  const { id } = await createOrganization(db, {
    name: `Checkout ${prefix} ${tag}`,
    timezone: 'Asia/Manila',
    currency,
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

async function service(orgId: string, extra: object = {}): Promise<string> {
  const row = await db.service.create({
    data: {
      organizationId: orgId,
      name: `Tour ${randomUUID().slice(0, 8)}`,
      status: 'PUBLISHED',
      durationMinutes: 480,
      defaultCapacity: 10,
      adultPrice: 150000,
      childPrice: 100000,
      infantPrice: 0,
      depositPercent: 30,
      fees: {
        create: [
          { name: 'Environmental fee', amount: 20000, collection: 'PAY_ON_DAY', position: 0 },
        ],
      },
      ...extra,
    },
  });
  return row.id;
}

async function departure(orgId: string, serviceId: string, capacity = 10): Promise<string> {
  const row = await db.departure.create({
    data: {
      organizationId: orgId,
      serviceId,
      startsAt: new Date(Date.now() + 7 * DAY),
      capacity,
    },
  });
  return row.id;
}

function guestBody(departureId: string, extra: object = {}) {
  return {
    idempotencyKey: randomUUID(),
    departureId,
    adults: 2,
    children: 1,
    guest: { name: 'Juan Dela Cruz', phone: '0917 123 4567', email: 'juan@example.test' },
    ...extra,
  };
}

function book(slug: string, body: object) {
  return request(app)
    .post(`/api/v1/public/organizations/${slug}/bookings`)
    .set('origin', WEB_ORIGIN)
    .set('x-forwarded-for', nextClientIp())
    .send(body);
}

const errorOf = (res: request.Response) => errorResponseSchema.parse(res.body).error;
const seatsOf = async (id: string) =>
  (await db.departure.findUniqueOrThrow({ where: { id }, select: { seatsTaken: true } }))
    .seatsTaken;
const bookingsOn = (departureId: string) => db.booking.count({ where: { departureId } });

beforeAll(async () => {
  const email = `checkout-owner-${tag}@example.test`;
  userEmails.push(email);
  ownerId = (
    await createCredentialUser(built.auth, {
      email,
      password: `Pw-${randomUUID()}`,
      name: 'Owner',
      emailVerified: true,
    })
  ).id;
  paid = await org('ck');
  unconnected = await org('cn', { connected: false });
  dollars = await org('cu', { currency: 'USD' });
});

afterAll(async () => {
  await db.payment.deleteMany({ where: { organizationId: { in: orgIds } } });
  await db.booking.deleteMany({ where: { organizationId: { in: orgIds } } });
  await db.organization.deleteMany({ where: { id: { in: orgIds } } });
  await db.user.deleteMany({ where: { email: { in: userEmails } } });
  await db.$disconnect();
});

describe('which services guests can book online', () => {
  it('opens deposit services only with a connected account, pesos and payments on', async () => {
    const bookable = async (slug: string, target = app) => {
      const res = await request(target).get(`/api/v1/public/organizations/${slug}`);
      return Object.fromEntries(
        publicCatalogResponseSchema
          .parse(res.body)
          .services.map((s) => [s.depositPercent === null ? 'plain' : 'deposit', s.bookableOnline]),
      );
    };
    for (const o of [paid, unconnected, dollars]) {
      await service(o.id);
      await service(o.id, { depositPercent: null });
    }
    expect(await bookable(paid.slug)).toEqual({ deposit: true, plain: true });
    expect(await bookable(unconnected.slug)).toEqual({ deposit: false, plain: true });
    expect(await bookable(dollars.slug)).toEqual({ deposit: false, plain: true });
    const off = buildTestApp({ db, paymentsConfigured: false });
    expect(await bookable(paid.slug, off.app)).toEqual({ deposit: false, plain: true });
  });

  it('takes deposits on a production server only with a live account (test mode moves no money)', async () => {
    const live = buildTestApp({ db, liveKeysOnly: true, gateway });
    const bookOn = (target: typeof app, slug: string, body: object) =>
      request(target)
        .post(`/api/v1/public/organizations/${slug}/bookings`)
        .set('origin', WEB_ORIGIN)
        .set('x-forwarded-for', nextClientIp())
        .send(body);
    const catalog = async (slug: string) =>
      publicCatalogResponseSchema
        .parse((await request(live.app).get(`/api/v1/public/organizations/${slug}`)).body)
        .services.map((s) => s.bookableOnline);

    // `paid` has a test account.
    const testDep = await departure(paid.id, await service(paid.id));
    expect(new Set(await catalog(paid.slug)).has(true)).toBe(
      // Only its services without a deposit stay bookable.
      (await db.service.count({ where: { organizationId: paid.id, depositPercent: null } })) > 0,
    );
    const before = gateway.checkouts.length;
    const refused = await bookOn(live.app, paid.slug, guestBody(testDep));
    expect(refused.status).toBe(409);
    expect(errorOf(refused).message).toBe(DEPOSIT_UNAVAILABLE_MESSAGE);
    expect(gateway.checkouts.length).toBe(before);
    expect(await bookingsOn(testDep)).toBe(0);

    const liveOrg = await org('lv');
    await db.organizationGateway.update({
      where: { organizationId: liveOrg.id },
      data: { mode: 'LIVE', publicKey: `pk_live_${short}public` },
    });
    const liveDep = await departure(liveOrg.id, await service(liveOrg.id));
    expect(await catalog(liveOrg.slug)).toEqual([true]);
    expect((await bookOn(live.app, liveOrg.slug, guestBody(liveDep))).status).toBe(201);
  });
});

describe('booking with a deposit', () => {
  it('opens a checkout, then holds the seats in a PENDING booking with its payment attempt', async () => {
    const dep = await departure(paid.id, await service(paid.id));
    const before = gateway.checkouts.length;
    const sentBefore = emails.sent.length;
    const started = Date.now();
    const res = await book(paid.slug, guestBody(dep));
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const { booking, token } = guestBookingResponseSchema.parse(res.body);

    // 2 adults and a child: 400,000.00 price; 30% is 120,000.00. The fee paid on the day is not
    // part of the deposit.
    expect(booking.status).toBe('PENDING');
    expect(booking.deposit).toMatchObject({ amount: 120000, paid: false });
    // Total: 400,000.00 plus the fee for 2 adults and a child (60,000.00), all still to pay.
    expect(booking.toPayAmount).toBe(460000);
    const checkout = gateway.checkouts.at(-1)!;
    expect(gateway.checkouts.length).toBe(before + 1);
    expect(booking.deposit?.payUrl).toBe(checkout.url);
    const holdEnds = Date.parse(booking.deposit!.holdExpiresAt!);
    expect(holdEnds - started).toBeGreaterThan((BOOKING_HOLD_MINUTES * 60 - 5) * 1000);
    expect(holdEnds - started).toBeLessThan((BOOKING_HOLD_MINUTES * 60 + 5) * 1000);

    const row = await db.booking.findUniqueOrThrow({
      where: { reference: booking.reference },
      include: { payments: true, statusChanges: true },
    });
    expect(row).toMatchObject({ status: 'PENDING', depositAmount: 120000, seatsHeld: 3 });
    expect(row.holdExpiresAt?.toISOString()).toBe(booking.deposit?.holdExpiresAt);
    expect(row.statusChanges.map((c) => c.toStatus)).toEqual(['PENDING']);
    expect(row.payments).toHaveLength(1);
    expect(row.payments[0]).toMatchObject({
      kind: 'PAYMENT',
      status: 'PENDING',
      provider: 'PAYMONGO',
      providerReference: checkout.id,
      method: null,
      receivedAt: null,
      amount: 120000,
      currency: 'PHP',
      checkoutUrl: checkout.url,
    });
    expect(row.payments[0]!.expiresAt?.getTime()).toBe(row.holdExpiresAt?.getTime());
    expect(await seatsOf(dep)).toBe(3);

    // The checkout: the deposit only, in pesos, with the business's own key, coming back to the
    // guest's booking link. Ids only in the metadata.
    expect(checkout.secretKey).toBe(SECRET_KEY);
    expect(checkout.request).toMatchObject({
      amount: 120000,
      currency: 'PHP',
      referenceNumber: booking.reference,
      metadata: { organizationId: paid.id, bookingId: row.id, reference: booking.reference },
    });
    expect(checkout.request.name).toMatch(/^Deposit: Tour /);
    const back = `${WEB_ORIGIN}/b/${paid.slug}/bookings/${booking.reference}?t=${token}`;
    expect(checkout.request.successUrl).toBe(`${back}&checkout=done`);
    expect(checkout.request.cancelUrl).toBe(back);
    expect(JSON.stringify(checkout.request)).not.toMatch(/Juan|0917|juan@/);

    // The business hears of it once paid (part 5), not while it waits.
    expect(emails.sent.length).toBe(sentBefore);
  });

  it('returns a widget booking to the widget’s booking page (ADR-0006 decision 5)', async () => {
    const dep = await departure(paid.id, await service(paid.id));
    const res = await book(paid.slug, { ...guestBody(dep), returnTo: 'embed' });
    expect(res.status).toBe(201);
    const { booking, token } = guestBookingResponseSchema.parse(res.body);
    const checkout = gateway.checkouts.at(-1)!;
    const back = `${WEB_ORIGIN}/embed/b/${paid.slug}/bookings/${booking.reference}?t=${token}`;
    expect(checkout.request.successUrl).toBe(`${back}&checkout=done`);
    expect(checkout.request.cancelUrl).toBe(back);
    // Only the landing page changes: the booking waits for the verified webhook as any other.
    expect(booking.status).toBe('PENDING');
  });

  it('returns a booking made on the business’s own domain to that domain (ADR-0017)', async () => {
    const own = await org('owndomain');
    await setOrganizationPlan(db, own.id, 'WEBSITE');
    const hostname = `pay-${short}.com`;
    await db.organizationDomain.create({
      data: {
        organizationId: own.id,
        hostname,
        withWww: true,
        token: 'made-up',
        status: 'LIVE',
        claimed: true,
        liveAt: new Date(),
      },
    });
    const dep = await departure(own.id, await service(own.id));
    const origin = `http://${hostname}:3000`;
    const res = await request(app)
      .post(`/api/v1/public/organizations/${own.slug}/bookings`)
      .set('origin', origin)
      .set('x-forwarded-for', nextClientIp())
      .send(guestBody(dep));
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const { booking, token } = guestBookingResponseSchema.parse(res.body);
    const checkout = gateway.checkouts.at(-1)!;
    const back = `${origin}/bookings/${booking.reference}?t=${token}`;
    expect(checkout.request.successUrl).toBe(`${back}&checkout=done`);
    expect(checkout.request.cancelUrl).toBe(back);
    expect(booking.status).toBe('PENDING');
  });

  it('refuses a return page it does not know', async () => {
    const dep = await departure(paid.id, await service(paid.id));
    const res = await book(paid.slug, { ...guestBody(dep), returnTo: 'https://evil.example' });
    expect(res.status).toBe(400);
  });

  it('answers a repeated request with the same booking and checkout', async () => {
    const dep = await departure(paid.id, await service(paid.id));
    const body = guestBody(dep);
    const first = guestBookingResponseSchema.parse((await book(paid.slug, body)).body);
    const count = gateway.checkouts.length;
    const again = await book(paid.slug, body);
    expect(again.status).toBe(200);
    const second = guestBookingResponseSchema.parse(again.body);
    expect(second.booking.reference).toBe(first.booking.reference);
    expect(second.booking.deposit?.payUrl).toBe(first.booking.deposit?.payUrl);
    expect(gateway.checkouts.length).toBe(count);
    expect(await seatsOf(dep)).toBe(3);
  });

  it('makes one booking for simultaneous requests with the same key, closing the extra checkout', async () => {
    const dep = await departure(paid.id, await service(paid.id));
    const body = guestBody(dep);
    const before = gateway.checkouts.length;
    const results = await Promise.all([book(paid.slug, body), book(paid.slug, body)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 201]);
    const [a, b] = results.map((r) => guestBookingResponseSchema.parse(r.body).booking);
    expect(a!.reference).toBe(b!.reference);
    expect(await bookingsOn(dep)).toBe(1);
    expect(await seatsOf(dep)).toBe(3);
    const saved = await db.payment.findFirstOrThrow({
      where: { booking: { departureId: dep } },
      select: { providerReference: true },
    });
    for (const c of gateway.checkouts.slice(before)) {
      expect(c.status).toBe(c.id === saved.providerReference ? 'active' : 'expired');
    }
  });

  it('closes the deposit attempt when staff cancel the booking', async () => {
    const dep = await departure(paid.id, await service(paid.id));
    const { booking } = guestBookingResponseSchema.parse(
      (await book(paid.slug, guestBody(dep))).body,
    );
    const row = await db.booking.findUniqueOrThrow({ where: { reference: booking.reference } });
    const organization = (await findPublicOrganization(db, paid.slug))!;
    await cancelBooking(db, organization, ownerId, row.id, 'Guest called');
    const payment = await db.payment.findFirstOrThrow({ where: { bookingId: row.id } });
    expect(payment.status).toBe('CANCELLED');
    expect(await seatsOf(dep)).toBe(0);
  });

  it('shows the pay link on the booking page only while the hold lasts', async () => {
    const dep = await departure(paid.id, await service(paid.id));
    const { booking, token } = guestBookingResponseSchema.parse(
      (await book(paid.slug, guestBody(dep))).body,
    );
    const view = async () =>
      guestBookingResponseSchema.parse(
        (
          await request(app)
            .get(`/api/v1/public/organizations/${paid.slug}/bookings/${booking.reference}`)
            .query({ t: token })
        ).body,
      ).booking;
    expect((await view()).deposit?.payUrl).toBe(booking.deposit?.payUrl);
    const past = new Date(Date.now() - 1000);
    await db.booking.update({
      where: { reference: booking.reference },
      data: { holdExpiresAt: past },
    });
    expect((await view()).deposit).toMatchObject({ amount: 120000, paid: false, payUrl: null });
  });

  it('saves nothing and holds no seats when PayMongo is down; a retry then works', async () => {
    const dep = await departure(paid.id, await service(paid.id));
    const body = guestBody(dep);
    gateway.fail.createCheckout = 'UNAVAILABLE';
    try {
      const res = await book(paid.slug, body);
      expect(res.status).toBe(503);
      expect(errorOf(res).message).toBe(CHECKOUT_UNAVAILABLE_MESSAGE);
    } finally {
      delete gateway.fail.createCheckout;
    }
    expect(await bookingsOn(dep)).toBe(0);
    expect(await seatsOf(dep)).toBe(0);
    expect((await book(paid.slug, body)).status).toBe(201);
  });

  it('refuses with "contact the business" when PayMongo refuses the keys or the checkout', async () => {
    const dep = await departure(paid.id, await service(paid.id));
    for (const [kind, message] of [
      ['INVALID_KEYS', DEPOSIT_UNAVAILABLE_MESSAGE],
      ['REJECTED', CHECKOUT_REFUSED_MESSAGE],
    ] as const) {
      gateway.fail.createCheckout = kind;
      try {
        const res = await book(paid.slug, guestBody(dep));
        expect(res.status).toBe(409);
        expect(errorOf(res).message).toBe(message);
      } finally {
        delete gateway.fail.createCheckout;
      }
    }
    expect(await bookingsOn(dep)).toBe(0);
  });

  it('refuses without a connected account, or in another currency, before any checkout', async () => {
    const before = gateway.checkouts.length;
    for (const o of [unconnected, dollars]) {
      const dep = await departure(o.id, await service(o.id));
      const res = await book(o.slug, guestBody(dep));
      expect(res.status).toBe(409);
      expect(errorOf(res).message).toBe(DEPOSIT_UNAVAILABLE_MESSAGE);
      expect(await seatsOf(dep)).toBe(0);
    }
    expect(gateway.checkouts.length).toBe(before);
  });

  it('refuses a departure without enough seats before opening a checkout', async () => {
    const dep = await departure(paid.id, await service(paid.id), 2);
    const before = gateway.checkouts.length;
    const res = await book(paid.slug, guestBody(dep));
    expect(res.status).toBe(409);
    expect(errorOf(res).message).toBe('Only 2 seats are left.');
    expect(gateway.checkouts.length).toBe(before);
  });

  it('closes the checkout and books nothing when the price changed meanwhile', async () => {
    const serviceId = await service(paid.id);
    const dep = await departure(paid.id, serviceId);
    const organization = (await findPublicOrganization(db, paid.slug))!;
    const abandoned: string[] = [];
    await expect(
      createBooking(
        db,
        organization,
        {
          kind: 'GUEST',
          checkout: {
            provider: 'PAYMONGO',
            async start() {
              // The owner edits the price after the checkout opened.
              await db.service.update({ where: { id: serviceId }, data: { adultPrice: 160000 } });
              return { id: `cs_race_${short}`, url: 'https://checkout.paymongo.test/race' };
            },
            abandon(id) {
              abandoned.push(id);
              return Promise.resolve();
            },
          },
        },
        {
          ...guestBody(dep),
          isPrivate: false,
          infants: 0,
          notes: '',
          source: 'ONLINE',
          sourceNote: '',
        },
      ),
    ).rejects.toMatchObject({ code: 'CONFLICT', message: PRICE_CHANGED_MESSAGE });
    expect(abandoned).toEqual([`cs_race_${short}`]);
    expect(await bookingsOn(dep)).toBe(0);
    expect(await seatsOf(dep)).toBe(0);
  });

  it('refuses a deposit set after the check but before the booking is saved', async () => {
    const serviceId = await service(paid.id, { depositPercent: null });
    const dep = await departure(paid.id, serviceId);
    const organization = (await findPublicOrganization(db, paid.slug))!;
    // The owner adds a deposit right after the booking's first read saw none.
    const racing = db.$extends({
      query: {
        departure: {
          async findFirst({ args, query }) {
            const result = await query(args);
            await db.service.update({ where: { id: serviceId }, data: { depositPercent: 50 } });
            return result;
          },
        },
      },
    }) as unknown as typeof db;
    await expect(
      createBooking(
        racing,
        organization,
        { kind: 'GUEST' },
        {
          ...guestBody(dep),
          isPrivate: false,
          infants: 0,
          notes: '',
          source: 'ONLINE',
          sourceNote: '',
        },
      ),
    ).rejects.toMatchObject({ code: 'CONFLICT', message: DEPOSIT_UNAVAILABLE_MESSAGE });
    expect(await bookingsOn(dep)).toBe(0);
    expect(await seatsOf(dep)).toBe(0);
  });

  it('never oversells the last seats, and closes the checkouts of the requests that lost', async () => {
    const dep = await departure(paid.id, await service(paid.id), 3);
    const before = gateway.checkouts.length;
    const results = await Promise.all(
      Array.from({ length: 4 }, () => book(paid.slug, guestBody(dep, { children: 0 }))),
    );
    const statuses = results.map((r) => r.status).sort();
    expect(statuses.filter((s) => s === 201)).toHaveLength(1);
    expect(statuses.filter((s) => s === 409)).toHaveLength(3);
    expect(await seatsOf(dep)).toBe(2);
    const opened = gateway.checkouts.slice(before);
    const saved = await db.payment.findMany({
      where: { booking: { departureId: dep } },
      select: { providerReference: true },
    });
    expect(saved).toHaveLength(1);
    for (const c of opened) {
      expect(c.status).toBe(c.id === saved[0]!.providerReference ? 'active' : 'expired');
    }
  });

  it('confirms at once when the price is 0, and staff bookings take no deposit', async () => {
    const free = await departure(
      paid.id,
      await service(paid.id, { adultPrice: 0, childPrice: 0, fees: undefined }),
    );
    const res = await book(paid.slug, guestBody(free));
    expect(res.status).toBe(201);
    const view = guestBookingResponseSchema.parse(res.body).booking;
    expect(view.status).toBe('CONFIRMED');
    expect(view.deposit).toBeNull();

    const dep = await departure(paid.id, await service(paid.id));
    const organization = (await findPublicOrganization(db, paid.slug))!;
    const { booking } = await createBooking(
      db,
      organization,
      { kind: 'STAFF', actorId: ownerId },
      {
        ...guestBody(dep),
        isPrivate: false,
        infants: 0,
        notes: '',
        source: 'WALK_IN',
        sourceNote: '',
      },
    );
    expect(booking.status).toBe('CONFIRMED');
    expect(booking.depositAmount).toBeNull();
    expect(await db.payment.count({ where: { bookingId: booking.id } })).toBe(0);
  });
});

describe('unpaid holds take at most half of a departure (owner decision, 2026-12-07)', () => {
  const party = (adults: number) => ({ adults, children: 0 });
  const held = (departureId: string) =>
    db.booking.count({ where: { departureId, status: 'PENDING' } });

  it('refuses a hold past half the seats, before opening a checkout, saying what is left', async () => {
    const dep = await departure(paid.id, await service(paid.id), 10); // limit 5
    expect((await book(paid.slug, guestBody(dep, party(3)))).status).toBe(201);
    const before = gateway.checkouts.length;
    const over = await book(paid.slug, guestBody(dep, party(3)));
    expect(over.status).toBe(409);
    expect(errorOf(over).message).toBe(holdLimitMessage(2));
    expect(errorOf(over).message).toContain('Only 2 seats');
    expect(gateway.checkouts.length).toBe(before);
    expect((await book(paid.slug, guestBody(dep, party(2)))).status).toBe(201);
    const full = await book(paid.slug, guestBody(dep, party(1)));
    expect(errorOf(full).message).toBe(holdLimitMessage(0));
    expect(await seatsOf(dep)).toBe(5);
    expect(await held(dep)).toBe(2);
  });

  it('rounds up, so a small departure can still be held', async () => {
    const one = await departure(paid.id, await service(paid.id), 1);
    expect((await book(paid.slug, guestBody(one, party(1)))).status).toBe(201);
    const three = await departure(paid.id, await service(paid.id), 3);
    expect((await book(paid.slug, guestBody(three, party(2)))).status).toBe(201);
    expect((await book(paid.slug, guestBody(three, party(1)))).status).toBe(409);
  });

  it('does not count paid bookings, bookings without a deposit, or staff bookings', async () => {
    const serviceId = await service(paid.id);
    const dep = await departure(paid.id, serviceId, 10);
    const first = await book(paid.slug, guestBody(dep, party(5)));
    expect(first.status).toBe(201);
    // Paid: what the webhook does to the booking.
    await db.booking.update({
      where: { reference: guestBookingResponseSchema.parse(first.body).booking.reference },
      data: { status: 'CONFIRMED', holdExpiresAt: null },
    });
    expect((await book(paid.slug, guestBody(dep, party(5)))).status).toBe(201);
    expect(await seatsOf(dep)).toBe(10);

    // Without a deposit, an online booking is confirmed at once: no hold, no limit.
    const free = await departure(paid.id, await service(paid.id, { depositPercent: null }), 10);
    expect((await book(paid.slug, guestBody(free, party(8)))).status).toBe(201);

    // Staff take any seats left, holds or not.
    const mixed = await departure(paid.id, serviceId, 10);
    expect((await book(paid.slug, guestBody(mixed, party(5)))).status).toBe(201);
    const organization = (await findPublicOrganization(db, paid.slug))!;
    const { booking } = await createBooking(
      db,
      organization,
      { kind: 'STAFF', actorId: ownerId },
      {
        ...guestBody(mixed, party(5)),
        isPrivate: false,
        infants: 0,
        notes: '',
        source: 'WALK_IN',
        sourceNote: '',
      },
    );
    expect(booking.status).toBe('CONFIRMED');
    expect(await seatsOf(mixed)).toBe(10);
  });

  it('frees room for holds when one ends', async () => {
    const dep = await departure(paid.id, await service(paid.id), 10);
    const first = await book(paid.slug, guestBody(dep, party(5)));
    expect((await book(paid.slug, guestBody(dep, party(1)))).status).toBe(409);
    // What the hold sweep does when the hold ends unpaid.
    await db.$transaction([
      db.booking.update({
        where: { reference: guestBookingResponseSchema.parse(first.body).booking.reference },
        data: { status: 'EXPIRED', holdExpiresAt: null },
      }),
      db.departure.update({ where: { id: dep }, data: { seatsTaken: { decrement: 5 } } }),
    ]);
    expect((await book(paid.slug, guestBody(dep, party(1)))).status).toBe(201);
  });

  it('shows guests how many seats can be booked online, by the rule that refuses them', async () => {
    const serviceId = await service(paid.id);
    const dep = await departure(paid.id, serviceId, 10); // 5 for holds
    const listed = async () => {
      const res = await request(app)
        .get(`/api/v1/public/organizations/${paid.slug}/departures`)
        .set('x-forwarded-for', nextClientIp())
        .query({
          serviceId,
          from: new Date(Date.now() + 6 * DAY).toISOString().slice(0, 10),
          to: new Date(Date.now() + 8 * DAY).toISOString().slice(0, 10),
        });
      const found = publicDeparturesResponseSchema
        .parse(res.body)
        .departures.find((d) => d.id === dep);
      return [found?.seatsLeft, found?.onlineSeatsLeft];
    };
    expect(await listed()).toEqual([10, 5]);
    expect((await book(paid.slug, guestBody(dep, party(3)))).status).toBe(201);
    expect(await listed()).toEqual([7, 2]);
    // One more than shown is refused; what is shown is booked.
    expect((await book(paid.slug, guestBody(dep, party(3)))).status).toBe(409);
    expect((await book(paid.slug, guestBody(dep, party(2)))).status).toBe(201);
    expect(await listed()).toEqual([5, 0]);
  });

  it('lets only one of several simultaneous holds through the limit, closing the others', async () => {
    // 10 seats would fit three parties of 3; the limit of 5 fits one.
    const dep = await departure(paid.id, await service(paid.id), 10);
    const before = gateway.checkouts.length;
    const results = await Promise.all(
      Array.from({ length: 4 }, () => book(paid.slug, guestBody(dep, party(3)))),
    );
    const statuses = results.map((r) => r.status);
    expect(statuses.filter((s) => s === 201)).toHaveLength(1);
    expect(statuses.filter((s) => s === 409)).toHaveLength(3);
    expect(await seatsOf(dep)).toBe(3);
    expect(await held(dep)).toBe(1);
    const saved = await db.payment.findMany({
      where: { booking: { departureId: dep } },
      select: { providerReference: true },
    });
    for (const c of gateway.checkouts.slice(before)) {
      expect(c.status).toBe(c.id === saved[0]!.providerReference ? 'active' : 'expired');
    }
  });
});

describe('a cooldown after a hold ends unpaid (owner decision, 2026-12-08)', () => {
  const party = { adults: 4, children: 0 };
  /** What the hold sweep writes when a hold ends unpaid, `minutesAgo` minutes ago. */
  async function expireUnpaid(res: request.Response, minutesAgo = 1) {
    const { reference } = guestBookingResponseSchema.parse(res.body).booking;
    const booking = await db.booking.update({
      where: { reference },
      data: {
        status: 'EXPIRED',
        holdExpiresAt: null,
        statusChanges: {
          create: { fromStatus: 'PENDING', toStatus: 'EXPIRED', reason: 'test', changedById: null },
        },
      },
      select: { id: true, departureId: true, seatsHeld: true },
    });
    await db.departure.update({
      where: { id: booking.departureId },
      data: { seatsTaken: { decrement: booking.seatsHeld } },
    });
    await db.bookingStatusChange.updateMany({
      where: { bookingId: booking.id, toStatus: 'EXPIRED' },
      data: { createdAt: new Date(Date.now() - minutesAgo * 60_000) },
    });
  }
  const guest = (phone: string, email?: string) => ({
    guest: { name: 'Repeat Guest', phone, ...(email ? { email } : {}) },
  });

  it('matches phone numbers by their last 10 digits', () => {
    expect(phoneKey('+63 917 123 4567')).toBe(phoneKey('0917-123-4567'));
    expect(phoneKey('+63 917 123 4567')).not.toBe(phoneKey('0917 123 4568'));
  });

  it('refuses the same phone or email on that departure for an hour, before any checkout', async () => {
    const serviceId = await service(paid.id);
    const dep = await departure(paid.id, serviceId, 10);
    const first = await book(
      paid.slug,
      guestBody(dep, { ...party, ...guest('0917 555 0001', 'repeat@example.test') }),
    );
    expect(first.status).toBe(201);
    await expireUnpaid(first);

    const before = gateway.checkouts.length;
    const samePhone = await book(
      paid.slug,
      guestBody(dep, { ...party, ...guest('+63 917 555 0001', 'other@example.test') }),
    );
    expect(samePhone.status).toBe(409);
    expect(errorOf(samePhone).message).toBe(HOLD_COOLDOWN_MESSAGE);
    const sameEmail = await book(
      paid.slug,
      guestBody(dep, { ...party, ...guest('0917 555 0002', 'Repeat@Example.test') }),
    );
    expect(sameEmail.status).toBe(409);
    expect(gateway.checkouts.length).toBe(before);

    // Someone else, or the same guest on another departure, books as usual.
    expect(
      (await book(paid.slug, guestBody(dep, { ...party, ...guest('0917 555 0003') }))).status,
    ).toBe(201);
    const other = await departure(paid.id, serviceId, 10);
    expect(
      (
        await book(
          paid.slug,
          guestBody(other, { ...party, ...guest('0917 555 0001', 'repeat@example.test') }),
        )
      ).status,
    ).toBe(201);
  });

  it('lets the guest book again after the hour', async () => {
    const dep = await departure(paid.id, await service(paid.id), 10);
    const first = await book(paid.slug, guestBody(dep, { ...party, ...guest('0917 555 0011') }));
    await expireUnpaid(first, 61);
    expect(
      (await book(paid.slug, guestBody(dep, { ...party, ...guest('0917 555 0011') }))).status,
    ).toBe(201);
  });

  it('does not count a booking staff cancelled', async () => {
    const dep = await departure(paid.id, await service(paid.id), 10);
    const first = await book(paid.slug, guestBody(dep, { ...party, ...guest('0917 555 0021') }));
    const { reference } = guestBookingResponseSchema.parse(first.body).booking;
    const row = await db.booking.findUniqueOrThrow({ where: { reference }, select: { id: true } });
    const organization = (await findPublicOrganization(db, paid.slug))!;
    await cancelBooking(db, organization, ownerId, row.id, 'Guest asked');
    expect(
      (await book(paid.slug, guestBody(dep, { ...party, ...guest('0917 555 0021') }))).status,
    ).toBe(201);
  });
});
