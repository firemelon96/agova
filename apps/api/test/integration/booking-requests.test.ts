import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import { createCredentialUser } from '@agova/auth';
import { createMemorySender } from '@agova/notifications';
import { paymentKeysKey, sealSecret } from '@agova/payments';
import {
  bookingResponseSchema,
  bookingsResponseSchema,
  errorResponseSchema,
  guestBookingResponseSchema,
  publicCatalogResponseSchema,
  publicDeparturesResponseSchema,
  REQUEST_PAY_HOURS,
  REQUEST_REPLY_HOURS,
} from '@agova/validation';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  createBooking,
  DEPOSIT_UNAVAILABLE_MESSAGE,
  HOLD_COOLDOWN_MESSAGE,
  holdLimitMessage,
  REQUEST_CUTOFF_MESSAGE,
  REQUEST_EMAIL_KEPT_MESSAGE,
  REQUEST_EMAIL_MESSAGE,
  REQUEST_OPEN_MESSAGE,
} from '../../src/bookings/bookings';
import { REQUEST_WAITING_PAYMENT_MESSAGE } from '../../src/bookings/payments';
import { createLogger } from '../../src/logger';
import {
  APPROVE_NEEDS_PAYMENTS_MESSAGE,
  NOT_A_REQUEST_MESSAGE,
  REQUEST_APPROVED_MESSAGE,
  REQUEST_APPROVED_REASON,
  REQUEST_CLOSED_MESSAGE,
  REQUEST_DECLINED_REASON,
  REQUEST_EXPIRED_MESSAGE,
  TOO_LATE_TO_PAY_MESSAGE,
} from '../../src/bookings/requests';
import { createOrganization } from '../../src/organizations/service';
import { secretKeyContext } from '../../src/payments/gateway';
import { HOLD_EXPIRED_REASON, REQUEST_EXPIRED_REASON, sweepHolds } from '../../src/payments/holds';
import { bookingLinkKey, GUEST_NAME_HIDDEN } from '../../src/public/bookings';
import { createBookingNotifier } from '../../src/public/notify';
import { buildTestApp, nextClientIp, TEST_PAYMENT_KEYS_SECRET, WEB_ORIGIN } from '../helpers';
import { integrationDb } from './db';

// On-request bookings (ADR-0004 decision 3) against real PostgreSQL: a guest's request holds its
// seats unpaid until the business answers, or expires.
const db = integrationDb();
const sender = createMemorySender();
const { app, gateway, auth, logs } = buildTestApp({ db, emailSender: sender });
const keysKey = paymentKeysKey(TEST_PAYMENT_KEYS_SECRET);
const tag = randomUUID();
const short = tag.slice(0, 8);
const HOUR = 3600000;
const DAY = 24 * HOUR;
const SECRET_KEY = `sk_test_${short}secretkey`;
const orgIds: string[] = [];
const userEmails: string[] = [];

/** PayMongo connected. */
let connected: { id: string; slug: string };
/** No online payments. */
let plain: { id: string; slug: string };
let staffId: string;

async function org(prefix: string, withGateway: boolean) {
  const slug = `${prefix}-${short}`;
  const { id } = await createOrganization(db, {
    name: `Requests ${prefix} ${tag}`,
    timezone: 'Asia/Manila',
    slug,
    ownerUserId: staffId,
  });
  orgIds.push(id);
  if (withGateway) {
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
      name: `Request tour ${randomUUID().slice(0, 8)}`,
      status: 'PUBLISHED',
      confirmationMode: 'ON_REQUEST',
      durationMinutes: 480,
      defaultCapacity: 10,
      adultPrice: 150000,
      childPrice: 100000,
      ...extra,
    },
  });
  return row.id;
}

async function departure(
  orgId: string,
  serviceId: string,
  { capacity = 10, startsAt = new Date(Date.now() + 7 * DAY) } = {},
): Promise<string> {
  const row = await db.departure.create({
    data: { organizationId: orgId, serviceId, startsAt, capacity },
  });
  return row.id;
}

function guestBody(departureId: string, extra: object = {}, guest: object = {}) {
  return {
    idempotencyKey: randomUUID(),
    departureId,
    adults: 2,
    guest: {
      name: 'Juan Dela Cruz',
      phone: `0917 ${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`,
      email: `juan-${randomUUID().slice(0, 8)}@example.test`,
      ...guest,
    },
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

async function requested(slug: string, body: object) {
  const res = await book(slug, body);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return guestBookingResponseSchema.parse(res.body);
}

const errorOf = (res: request.Response) => errorResponseSchema.parse(res.body).error;
const seatsOf = async (id: string) =>
  (await db.departure.findUniqueOrThrow({ where: { id }, select: { seatsTaken: true } }))
    .seatsTaken;
const row = (reference: string) =>
  db.booking.findUniqueOrThrow({
    where: { reference },
    select: {
      id: true,
      status: true,
      isRequest: true,
      approvedAt: true,
      holdExpiresAt: true,
      depositAmount: true,
      createdById: true,
      payments: { select: { id: true } },
      statusChanges: { select: { toStatus: true, reason: true }, orderBy: { createdAt: 'asc' } },
    },
  });

const lines: string[] = [];
const sweepDeps = () => ({
  db,
  client: gateway.client,
  keysKey,
  liveKeysOnly: false,
  notifier: createBookingNotifier({
    db,
    sender,
    webOrigin: WEB_ORIGIN,
    linkKey: bookingLinkKey('requests-test-link-secret'),
  }),
  log: createLogger(
    { LOG_LEVEL: 'info' },
    new Writable({
      write(chunk: Buffer, _encoding, callback) {
        lines.push(chunk.toString());
        callback();
      },
    }),
  ),
  organizationIds: orgIds,
});

interface Person {
  id: string;
  cookie: string;
}

async function person(prefix: string): Promise<Person> {
  const email = `requests-${prefix}-${tag}@example.test`;
  userEmails.push(email);
  const password = `Pw-${randomUUID()}`;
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
  const setCookie = res.headers['set-cookie'] as unknown as string[];
  const cookie = setCookie.find((h) => h.startsWith('better-auth.session_token='));
  if (!cookie) throw new Error('No session cookie');
  return { id, cookie: cookie.split(';')[0] ?? '' };
}

let owner: Person, staff: Person, ownerB: Person, outsider: Person;
/** Another business, owned by ownerB. */
let other: { id: string; slug: string };

beforeAll(async () => {
  [owner, staff, ownerB, outsider] = (await Promise.all(
    ['owner', 'staff', 'ownerb', 'outsider'].map(person),
  )) as [Person, Person, Person, Person];
  staffId = owner.id;
  connected = await org('rq', true);
  plain = await org('rp', false);
  staffId = ownerB.id;
  other = await org('ro', false);
  staffId = owner.id;
  await db.membership.createMany({
    data: [
      { organizationId: connected.id, userId: staff.id, role: 'STAFF' },
      { organizationId: plain.id, userId: staff.id, role: 'STAFF' },
    ],
  });
});

afterAll(async () => {
  await db.payment.deleteMany({ where: { organizationId: { in: orgIds } } });
  await db.booking.deleteMany({ where: { organizationId: { in: orgIds } } });
  await db.organization.deleteMany({ where: { id: { in: orgIds } } });
  await db.user.deleteMany({ where: { email: { in: userEmails } } });
  await db.$disconnect();
});

describe('a guest request', () => {
  it('is listed as bookable online, with a deposit only where payments are online', async () => {
    const free = await service(plain.id, { name: `A free ${short}` });
    const deposit = await service(plain.id, { name: `B deposit ${short}`, depositPercent: 30 });
    const res = await request(app)
      .get(`/api/v1/public/organizations/${plain.slug}`)
      .set('x-forwarded-for', nextClientIp());
    const { services } = publicCatalogResponseSchema.parse(res.body);
    const flags = Object.fromEntries(services.map((s) => [s.id, s.bookableOnline]));
    expect(flags).toEqual({ [free]: true, [deposit]: false });
  });

  it('holds its seats as PENDING, unpaid, until the business replies within 24 hours', async () => {
    const dep = await departure(plain.id, await service(plain.id));
    const before = Date.now();
    const { booking } = await requested(plain.slug, guestBody(dep));
    expect(booking.status).toBe('PENDING');
    expect(booking.request).toEqual({ approved: false, replyBy: expect.any(String) as string });
    expect(booking.deposit).toBeNull();
    const replyBy = new Date(booking.request!.replyBy!).getTime();
    expect(replyBy).toBeGreaterThanOrEqual(before + REQUEST_REPLY_HOURS * HOUR);
    expect(replyBy).toBeLessThanOrEqual(Date.now() + REQUEST_REPLY_HOURS * HOUR);
    const saved = await row(booking.reference);
    expect(saved).toMatchObject({
      status: 'PENDING',
      isRequest: true,
      approvedAt: null,
      createdById: null,
      payments: [],
      statusChanges: [{ toStatus: 'PENDING', reason: null }],
    });
    expect(await seatsOf(dep)).toBe(2);
  });

  it('expires no later than the departure when it starts within 24 hours', async () => {
    const startsAt = new Date(Date.now() + 5 * HOUR);
    const dep = await departure(plain.id, await service(plain.id), { startsAt });
    const { booking } = await requested(plain.slug, guestBody(dep));
    expect(booking.request?.replyBy).toBe(startsAt.toISOString());
  });

  it('closes 2 hours before the departure', async () => {
    const dep = await departure(plain.id, await service(plain.id), {
      startsAt: new Date(Date.now() + 90 * 60000),
    });
    const res = await book(plain.slug, guestBody(dep));
    expect(res.status).toBe(409);
    expect(errorOf(res).message).toBe(REQUEST_CUTOFF_MESSAGE);
    expect(await seatsOf(dep)).toBe(0);
  });

  it('needs an email, since the business replies by email', async () => {
    const dep = await departure(plain.id, await service(plain.id));
    const body = guestBody(dep);
    const { email: _email, ...guest } = body.guest;
    const res = await book(plain.slug, { ...body, guest });
    expect(res.status).toBe(400);
    expect(errorOf(res).message).toBe(REQUEST_EMAIL_MESSAGE);
    expect(await seatsOf(dep)).toBe(0);
  });

  it('with a deposit, needs online payments, and opens no checkout until approved', async () => {
    const refused = await departure(plain.id, await service(plain.id, { depositPercent: 30 }));
    const res = await book(plain.slug, guestBody(refused));
    expect(res.status).toBe(409);
    expect(errorOf(res).message).toBe(DEPOSIT_UNAVAILABLE_MESSAGE);

    const dep = await departure(connected.id, await service(connected.id, { depositPercent: 30 }));
    const checkoutsBefore = gateway.checkouts.length;
    const { booking } = await requested(connected.slug, guestBody(dep));
    expect(booking.status).toBe('PENDING');
    expect(booking.request?.approved).toBe(false);
    // Asked for once approved: no pay link and no payment hold while it waits.
    expect(booking.deposit).toEqual({
      amount: 90000,
      paid: false,
      payUrl: null,
      holdExpiresAt: null,
    });
    expect(gateway.checkouts.length).toBe(checkoutsBefore);
    expect((await row(booking.reference)).payments).toEqual([]);
  });

  it('counts toward the half of the seats unpaid holds may take', async () => {
    const dep = await departure(plain.id, await service(plain.id), { capacity: 8 });
    await requested(plain.slug, guestBody(dep, { adults: 3 }));
    const res = await book(plain.slug, guestBody(dep, { adults: 2 }));
    expect(res.status).toBe(409);
    expect(errorOf(res).message).toBe(holdLimitMessage(1));
    expect(await seatsOf(dep)).toBe(3);
  });

  it('never takes more than the unpaid share when requests race', async () => {
    const dep = await departure(plain.id, await service(plain.id), { capacity: 10 });
    const results = await Promise.all(
      Array.from({ length: 6 }, () => book(plain.slug, guestBody(dep, { adults: 2 }))),
    );
    const made = results.filter((r) => r.status === 201).length;
    expect(made).toBe(2);
    expect(results.filter((r) => r.status === 409)).toHaveLength(4);
    expect(await seatsOf(dep)).toBe(4);
  });

  it('is not a request when staff book the same service: confirmed at once', async () => {
    const dep = await departure(plain.id, await service(plain.id));
    const { booking } = await createBooking(
      db,
      { id: plain.id, timezone: 'Asia/Manila', currency: 'PHP' },
      { kind: 'STAFF', actorId: staffId },
      {
        idempotencyKey: randomUUID(),
        departureId: dep,
        adults: 2,
        children: 0,
        infants: 0,
        isPrivate: false,
        source: 'WALK_IN',
        sourceNote: '',
        guest: { name: 'Walk In', phone: '0917 000 0000' },
        notes: '',
      },
    );
    expect(booking.status).toBe('CONFIRMED');
    expect(booking.request).toBeNull();
  });

  it('cannot be a private trip', async () => {
    const dep = await departure(plain.id, await service(plain.id, { privatePrice: 900000 }));
    const res = await book(plain.slug, guestBody(dep, { isPrivate: true }));
    expect(res.status).toBe(409);
    expect(await seatsOf(dep)).toBe(0);
  });
});

describe('on the public departures list', () => {
  it('requests count toward the online share, and close 2 hours before the start', async () => {
    const svc = await service(plain.id);
    const open = await departure(plain.id, svc, { capacity: 8 });
    const soon = await departure(plain.id, svc, {
      capacity: 8,
      startsAt: new Date(Date.now() + 90 * 60000),
    });
    await requested(plain.slug, guestBody(open, { adults: 3 }));
    const today = new Date();
    const date = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
    const res = await request(app)
      .get(`/api/v1/public/organizations/${plain.slug}/departures`)
      .query({
        serviceId: svc,
        from: date(today),
        to: date(new Date(today.getTime() + 8 * DAY)),
      })
      .set('x-forwarded-for', nextClientIp());
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const listed = publicDeparturesResponseSchema.parse(res.body).departures;
    expect(listed.find((d) => d.id === open)).toMatchObject({ seatsLeft: 5, onlineSeatsLeft: 1 });
    expect(listed.find((d) => d.id === soon)).toMatchObject({ seatsLeft: 8, onlineSeatsLeft: 0 });
  });
});

describe('a request nobody answers', () => {
  it('expires with its own reason, gives its seats back, and starts the cooldown', async () => {
    const dep = await departure(plain.id, await service(plain.id));
    const body = guestBody(dep);
    const { booking } = await requested(plain.slug, body);
    await db.booking.update({
      where: { reference: booking.reference },
      data: { holdExpiresAt: new Date(Date.now() - 1000) },
    });
    await sweepHolds(sweepDeps());
    const saved = await row(booking.reference);
    expect(saved.status).toBe('EXPIRED');
    expect(saved.statusChanges.at(-1)).toEqual({
      toStatus: 'EXPIRED',
      reason: REQUEST_EXPIRED_REASON,
    });
    expect(REQUEST_EXPIRED_REASON).not.toBe(HOLD_EXPIRED_REASON);
    expect(await seatsOf(dep)).toBe(0);

    // The same guest cannot ask again at once (owner decision, 2026-12-08).
    const again = await book(plain.slug, { ...guestBody(dep), guest: body.guest });
    expect(again.status).toBe(409);
    expect(errorOf(again).message).toBe(HOLD_COOLDOWN_MESSAGE);
    expect(await seatsOf(dep)).toBe(0);
  });

  it('starts the cooldown for the same inbox however its address is spelled', async () => {
    const dep = await departure(plain.id, await service(plain.id));
    const inbox = `ana.reyes.${short}`;
    const { booking } = await requested(
      plain.slug,
      guestBody(dep, {}, { email: `${inbox}+trip@gmail.com` }),
    );
    await db.booking.update({
      where: { reference: booking.reference },
      data: { holdExpiresAt: new Date(Date.now() - 1000) },
    });
    await sweepHolds(sweepDeps());
    // Another phone, the same inbox: refused (security review, 2026-12-08).
    const again = await book(
      plain.slug,
      guestBody(dep, {}, { email: `${inbox.replaceAll('.', '').toUpperCase()}@googlemail.com` }),
    );
    expect(again.status).toBe(409);
    expect(errorOf(again).message).toBe(HOLD_COOLDOWN_MESSAGE);
    // Another inbox at the same provider is not.
    expect(
      (await book(plain.slug, guestBody(dep, {}, { email: `x${short}@gmail.com` }))).status,
    ).toBe(201);
  });

  it('is kept while its reply time lasts', async () => {
    const dep = await departure(plain.id, await service(plain.id));
    const { booking } = await requested(plain.slug, guestBody(dep));
    await sweepHolds(sweepDeps());
    expect((await row(booking.reference)).status).toBe('PENDING');
  });
});

describe('database checks', () => {
  it('refuse an approval on a booking that is not a request, and a request without email', async () => {
    const dep = await departure(plain.id, await service(plain.id));
    const { booking } = await requested(plain.slug, guestBody(dep));
    await expect(
      db.booking.update({
        where: { reference: booking.reference },
        data: { guestEmail: null },
      }),
    ).rejects.toThrow();
    await expect(
      db.booking.update({
        where: { reference: booking.reference },
        data: { isRequest: false, approvedAt: new Date() },
      }),
    ).rejects.toThrow();
    await expect(
      db.booking.update({
        where: { reference: booking.reference },
        data: { approvedById: staffId },
      }),
    ).rejects.toThrow();
  });
});

// Answering requests (part 2): staff with bookings:manage approve or decline.

function answer(
  who: Person,
  orgId: string,
  bookingId: string,
  action: 'approve' | 'decline',
  body: object = {},
  origin = WEB_ORIGIN,
) {
  return request(app)
    .post(`/api/v1/organizations/${orgId}/bookings/${bookingId}/${action}`)
    .set('origin', origin)
    .set('cookie', who.cookie)
    .send(body);
}

const guestView = async (slug: string, reference: string, token: string) =>
  guestBookingResponseSchema.parse(
    (
      await request(app)
        .get(`/api/v1/public/organizations/${slug}/bookings/${reference}`)
        .query({ t: token })
    ).body,
  ).booking;

/** A new request on a new departure: its id, reference, link token and departure. */
async function newRequest(o: { id: string; slug: string }, extra: object = {}) {
  const dep = await departure(o.id, await service(o.id, extra));
  const { booking, token } = await requested(o.slug, guestBody(dep));
  const { id } = await row(booking.reference);
  return { id, reference: booking.reference, token, dep };
}

const payments = (bookingId: string) =>
  db.payment.findMany({
    where: { bookingId },
    select: {
      status: true,
      amount: true,
      expiresAt: true,
      checkoutUrl: true,
      providerReference: true,
    },
  });

describe('approving a request', () => {
  it('without a deposit, confirms it, and says who approved it', async () => {
    const r = await newRequest(plain);
    const res = await answer(staff, plain.id, r.id, 'approve');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const { booking } = bookingResponseSchema.parse(res.body);
    expect(booking.status).toBe('CONFIRMED');
    expect(booking.holdExpiresAt).toBeNull();
    expect(booking.request).toEqual({
      approvedAt: expect.any(String) as string,
      approvedBy: { id: staff.id, name: 'staff Person' },
    });
    expect(booking.history.at(-1)).toMatchObject({
      fromStatus: 'PENDING',
      toStatus: 'CONFIRMED',
      reason: REQUEST_APPROVED_REASON,
      changedBy: { id: staff.id },
    });
    expect(await seatsOf(r.dep)).toBe(2);
    expect((await guestView(plain.slug, r.reference, r.token)).request).toEqual({
      approved: true,
      replyBy: null,
    });

    // Again: nothing changes.
    const again = await answer(owner, plain.id, r.id, 'approve');
    expect(again.status).toBe(200);
    expect(bookingResponseSchema.parse(again.body).booking).toEqual(booking);
  });

  it('with a deposit, opens a checkout and gives the guest 24 hours to pay', async () => {
    const r = await newRequest(connected, { depositPercent: 30 });
    const before = Date.now();
    const res = await answer(owner, connected.id, r.id, 'approve');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const { booking } = bookingResponseSchema.parse(res.body);
    // Confirmed only by the verified payment, never by the approval.
    expect(booking.status).toBe('PENDING');
    expect(booking.request?.approvedBy).toEqual({ id: owner.id, name: 'owner Person' });
    const payBy = new Date(booking.holdExpiresAt!).getTime();
    expect(payBy).toBeGreaterThanOrEqual(before + REQUEST_PAY_HOURS * HOUR);
    expect(payBy).toBeLessThanOrEqual(Date.now() + REQUEST_PAY_HOURS * HOUR);
    const [attempt] = await payments(r.id);
    expect(attempt).toMatchObject({ status: 'PENDING', amount: 90000 });
    expect(attempt?.expiresAt?.toISOString()).toBe(booking.holdExpiresAt);
    const checkout = gateway.checkouts.find((c) => c.id === attempt?.providerReference)!;
    expect(checkout.request).toMatchObject({ amount: 90000, referenceNumber: r.reference });
    expect(checkout.request.successUrl).toContain(
      `/b/${connected.slug}/bookings/${r.reference}?t=${r.token}`,
    );
    const view = await guestView(connected.slug, r.reference, r.token);
    expect(view.request).toEqual({ approved: true, replyBy: null });
    expect(view.deposit).toEqual({
      amount: 90000,
      paid: false,
      payUrl: checkout.url,
      holdExpiresAt: booking.holdExpiresAt,
    });

    // The guest pays; the payment confirms it (here found by the sweep, as a webhook would).
    gateway.pay(checkout.id);
    await db.booking.update({
      where: { id: r.id },
      data: { holdExpiresAt: new Date(Date.now() - 1000) },
    });
    await sweepHolds(sweepDeps());
    expect((await row(r.reference)).status).toBe('CONFIRMED');
    expect(await seatsOf(r.dep)).toBe(2);
  });

  it('with a deposit left unpaid, expires when the pay time ends', async () => {
    const r = await newRequest(connected, { depositPercent: 30 });
    expect((await answer(owner, connected.id, r.id, 'approve')).status).toBe(200);
    await db.booking.update({
      where: { id: r.id },
      data: { holdExpiresAt: new Date(Date.now() - 1000) },
    });
    await sweepHolds(sweepDeps());
    const saved = await row(r.reference);
    expect(saved.status).toBe('EXPIRED');
    expect(saved.statusChanges.at(-1)?.reason).toBe(HOLD_EXPIRED_REASON);
    expect(await payments(r.id)).toMatchObject([{ status: 'EXPIRED', checkoutUrl: null }]);
    expect(await seatsOf(r.dep)).toBe(0);
  });

  it('changes nothing while PayMongo is down, and closes nothing it did not open', async () => {
    const r = await newRequest(connected, { depositPercent: 30 });
    gateway.fail.createCheckout = 'UNAVAILABLE';
    try {
      const res = await answer(owner, connected.id, r.id, 'approve');
      expect(res.status).toBe(503);
    } finally {
      delete gateway.fail.createCheckout;
    }
    expect(await row(r.reference)).toMatchObject({ status: 'PENDING', approvedAt: null });
    expect(await payments(r.id)).toEqual([]);
    expect((await answer(owner, connected.id, r.id, 'approve')).status).toBe(200);
  });

  it('with a deposit, needs online payments at the time of approval', async () => {
    const o = await org('rg', true);
    const r = await newRequest(o, { depositPercent: 30 });
    await db.organizationGateway.delete({ where: { organizationId: o.id } });
    const res = await answer(owner, o.id, r.id, 'approve');
    expect(res.status).toBe(409);
    expect(errorOf(res).message).toBe(APPROVE_NEEDS_PAYMENTS_MESSAGE);
    expect(await row(r.reference)).toMatchObject({ status: 'PENDING', approvedAt: null });
  });

  it('is refused once the reply time ended, swept or not, and for other bookings', async () => {
    const r = await newRequest(plain);
    await db.booking.update({
      where: { id: r.id },
      data: { holdExpiresAt: new Date(Date.now() - 1000) },
    });
    for (const action of ['approve', 'decline'] as const) {
      const res = await answer(owner, plain.id, r.id, action);
      expect(res.status).toBe(409);
      expect(errorOf(res).message).toBe(REQUEST_EXPIRED_MESSAGE);
    }
    expect(await seatsOf(r.dep)).toBe(2);
    await sweepHolds(sweepDeps());
    const swept = await answer(owner, plain.id, r.id, 'approve');
    expect(errorOf(swept).message).toBe(REQUEST_EXPIRED_MESSAGE);
    expect(await seatsOf(r.dep)).toBe(0);

    const dep = await departure(plain.id, await service(plain.id, { confirmationMode: 'INSTANT' }));
    const { booking } = await requested(plain.slug, guestBody(dep));
    const { id } = await row(booking.reference);
    const res = await answer(owner, plain.id, id, 'approve');
    expect(res.status).toBe(409);
    expect(errorOf(res).message).toBe(NOT_A_REQUEST_MESSAGE);
  });
});

describe('declining a request', () => {
  it('cancels it and gives its seats back; the note stays with the business', async () => {
    const r = await newRequest(plain);
    const res = await answer(staff, plain.id, r.id, 'decline', { note: 'Boat in repair' });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const { booking } = bookingResponseSchema.parse(res.body);
    expect(booking.status).toBe('CANCELLED');
    expect(booking.history.at(-1)).toMatchObject({
      toStatus: 'CANCELLED',
      reason: `${REQUEST_DECLINED_REASON} Boat in repair`,
      changedBy: { id: staff.id },
    });
    expect(await seatsOf(r.dep)).toBe(0);
    expect(logs()).not.toContain('Boat in repair');
    const view = await guestView(plain.slug, r.reference, r.token);
    expect(view.status).toBe('CANCELLED');
    expect(JSON.stringify(view)).not.toContain('Boat in repair');

    // Again: nothing changes. Approving it now is refused.
    const again = await answer(owner, plain.id, r.id, 'decline');
    expect(again.status).toBe(200);
    expect(await seatsOf(r.dep)).toBe(0);
    const approve = await answer(owner, plain.id, r.id, 'approve');
    expect(approve.status).toBe(409);
    expect(errorOf(approve).message).toBe(REQUEST_CLOSED_MESSAGE);
  });

  it('is refused once approved: the booking is cancelled instead', async () => {
    const r = await newRequest(connected, { depositPercent: 30 });
    expect((await answer(owner, connected.id, r.id, 'approve')).status).toBe(200);
    const res = await answer(owner, connected.id, r.id, 'decline');
    expect(res.status).toBe(409);
    expect(errorOf(res).message).toBe(REQUEST_APPROVED_MESSAGE);
  });

  it('refuses a body it does not know', async () => {
    const r = await newRequest(plain);
    expect((await answer(owner, plain.id, r.id, 'decline', { reason: 'x' })).status).toBe(400);
    expect((await answer(owner, plain.id, r.id, 'approve', { status: 'CONFIRMED' })).status).toBe(
      400,
    );
    expect((await row(r.reference)).status).toBe('PENDING');
  });
});

describe('answers at the same moment', () => {
  it('let exactly one of approve and decline win', async () => {
    for (let i = 0; i < 5; i++) {
      const r = await newRequest(plain);
      const [a, d] = await Promise.all([
        answer(owner, plain.id, r.id, 'approve'),
        answer(staff, plain.id, r.id, 'decline'),
      ]);
      const statuses = [a.status, d.status].sort();
      expect(statuses).toEqual([200, 409]);
      const saved = await row(r.reference);
      expect(saved.status).toBe(a.status === 200 ? 'CONFIRMED' : 'CANCELLED');
      expect(await seatsOf(r.dep)).toBe(saved.status === 'CONFIRMED' ? 2 : 0);
    }
  });

  it('open one checkout when approved twice at once', async () => {
    const r = await newRequest(connected, { depositPercent: 30 });
    const results = await Promise.all([
      answer(owner, connected.id, r.id, 'approve'),
      answer(staff, connected.id, r.id, 'approve'),
    ]);
    expect(results.map((x) => x.status)).toEqual([200, 200]);
    const attempts = await payments(r.id);
    expect(attempts).toHaveLength(1);
    // The other checkout, if one was opened, is closed again.
    const opened = gateway.checkouts.filter((c) => c.request.referenceNumber === r.reference);
    expect(opened.filter((c) => c.status === 'active')).toHaveLength(1);
  });
});

describe('who may answer', () => {
  it('is not found for another business and outsiders, and refused cross-site', async () => {
    const r = await newRequest(plain);
    for (const who of [ownerB, outsider]) {
      for (const action of ['approve', 'decline'] as const) {
        expect((await answer(who, plain.id, r.id, action)).status).toBe(404);
      }
    }
    // Another business's owner, through their own organization: the booking is not theirs.
    expect((await answer(ownerB, other.id, r.id, 'approve')).status).toBe(404);
    expect(
      (await answer(owner, plain.id, r.id, 'approve', {}, 'https://evil.example')).status,
    ).toBe(403);
    expect(await row(r.reference)).toMatchObject({ status: 'PENDING', approvedAt: null });
  });

  it('never reaches another business’s request, deposit or not, nor opens a checkout for it', async () => {
    const r = await newRequest(connected, { depositPercent: 30 });
    const opened = gateway.checkouts.length;
    for (const action of ['approve', 'decline'] as const) {
      const res = await answer(ownerB, other.id, r.id, action);
      expect(res.status, action).toBe(404);
    }
    expect(gateway.checkouts.length).toBe(opened);
    expect(await row(r.reference)).toMatchObject({ status: 'PENDING', approvedAt: null });
  });
});

describe('the requests list', () => {
  it('shows the business its waiting requests, soonest to expire first', async () => {
    const o = await org('rl', false);
    await db.membership.create({ data: { organizationId: o.id, userId: staff.id, role: 'STAFF' } });
    const late = await newRequest(o);
    const soon = await newRequest(o);
    await db.booking.update({
      where: { id: soon.id },
      data: { holdExpiresAt: new Date(Date.now() + HOUR) },
    });
    const answered = await newRequest(o);
    await answer(owner, o.id, answered.id, 'approve');
    const ended = await newRequest(o);
    await db.booking.update({
      where: { id: ended.id },
      data: { holdExpiresAt: new Date(Date.now() - 1000) },
    });
    await newRequest(other);

    const list = (who: Person, orgId = o.id) =>
      request(app)
        .get(`/api/v1/organizations/${orgId}/bookings/requests`)
        .set('cookie', who.cookie);
    const res = await list(staff);
    expect(res.status).toBe(200);
    const body = bookingsResponseSchema.parse(res.body);
    expect(body.bookings.map((b) => b.id)).toEqual([soon.id, late.id]);
    expect(body.truncated).toBe(false);
    expect((await list(ownerB)).status).toBe(404);
    expect((await list(outsider)).status).toBe(404);
  });
});

describe('emails about a request (part 3)', () => {
  // Its own app and sender: the requests above count toward the shared daily guest limit.
  const mailed = buildTestApp({ db });
  const sentFor = (reference: string) =>
    mailed.emails.sent
      .filter((m) => m.subject.includes(`(${reference})`))
      .map((m) => [m.to, m.subject.split(':')[0]]);
  const post = (path: string, who: Person, body: object = {}) =>
    request(mailed.app)
      .post(path)
      .set('origin', WEB_ORIGIN)
      .set('cookie', who.cookie)
      .set('x-forwarded-for', nextClientIp())
      .send(body);

  async function mailedRequest() {
    const dep = await departure(plain.id, await service(plain.id));
    const body = guestBody(dep);
    const res = await request(mailed.app)
      .post(`/api/v1/public/organizations/${plain.slug}/bookings`)
      .set('origin', WEB_ORIGIN)
      .set('x-forwarded-for', nextClientIp())
      .send(body);
    expect(res.status).toBe(201);
    const { booking } = guestBookingResponseSchema.parse(res.body);
    const { id } = await row(booking.reference);
    return { id, reference: booking.reference, email: body.guest.email };
  }

  it('asks the owner to answer, tells the guest, then tells the guest the approval', async () => {
    const r = await mailedRequest();
    await vi.waitFor(() =>
      expect(sentFor(r.reference).sort()).toEqual([
        [r.email, 'Booking request sent'],
        [`requests-owner-${tag}@example.test`, 'New booking request'],
      ]),
    );
    const res = await post(`/api/v1/organizations/${plain.id}/bookings/${r.id}/approve`, owner);
    expect(res.status).toBe(200);
    await vi.waitFor(() =>
      expect(sentFor(r.reference)).toContainEqual([r.email, 'Booking confirmed']),
    );
    // Approving again sends nothing more.
    await post(`/api/v1/organizations/${plain.id}/bookings/${r.id}/approve`, owner);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(sentFor(r.reference)).toHaveLength(3);
  });

  it('tells the guest a decline, without the business’s note', async () => {
    const r = await mailedRequest();
    await post(`/api/v1/organizations/${plain.id}/bookings/${r.id}/decline`, staff, {
      note: 'Rude guest',
    });
    await vi.waitFor(() =>
      expect(sentFor(r.reference)).toContainEqual([r.email, 'Booking request declined']),
    );
    const declined = mailed.emails.sent.find(
      (m) => m.subject.startsWith(`Booking request declined`) && m.subject.includes(r.reference),
    )!;
    expect(declined.text).not.toContain('Rude');
  });

  it('tells the guest a request expired unanswered', async () => {
    const dep = await departure(plain.id, await service(plain.id));
    const body = guestBody(dep);
    const { booking } = await requested(plain.slug, body);
    await db.booking.update({
      where: { reference: booking.reference },
      data: { holdExpiresAt: new Date(Date.now() - 1000) },
    });
    const sweepSender = createMemorySender();
    await sweepHolds({
      ...sweepDeps(),
      notifier: createBookingNotifier({
        db,
        sender: sweepSender,
        webOrigin: WEB_ORIGIN,
        linkKey: bookingLinkKey('requests-test-link-secret'),
      }),
    });
    // Other tests' ended requests are swept too: only this one's email is checked.
    expect(
      sweepSender.sent
        .filter((m) => m.subject.includes(`(${booking.reference})`))
        .map((m) => [m.to, m.subject.split(':')[0]]),
    ).toEqual([[body.guest.email, 'Booking request expired']]);
  });
});

describe('security review decisions (2026-12-08)', () => {
  it('one waiting request per phone or inbox on a departure; a decline frees it', async () => {
    const dep = await departure(plain.id, await service(plain.id));
    const other = await departure(plain.id, await service(plain.id));
    const first = guestBody(dep, {}, { email: `open.${short}+a@gmail.com` });
    const { booking } = await requested(plain.slug, first);
    for (const guest of [
      { phone: first.guest.phone }, // same phone, new email
      { email: `OPEN${short}@gmail.com` }, // same inbox, new phone
    ]) {
      const res = await book(plain.slug, guestBody(dep, {}, guest));
      expect(res.status, JSON.stringify(guest)).toBe(409);
      expect(errorOf(res).message).toBe(REQUEST_OPEN_MESSAGE);
    }
    expect(await seatsOf(dep)).toBe(2);
    // Another departure is another request.
    expect((await book(plain.slug, { ...guestBody(other), guest: first.guest })).status).toBe(201);
    // Once declined, the guest may ask again (a decline starts no cooldown).
    const { id } = await row(booking.reference);
    expect((await answer(owner, plain.id, id, 'decline')).status).toBe(200);
    expect((await book(plain.slug, { ...guestBody(dep), guest: first.guest })).status).toBe(201);
  });

  it('a request with a deposit cannot be approved less than an hour before the departure', async () => {
    const r = await newRequest(connected, { depositPercent: 30 });
    await db.departure.update({
      where: { id: r.dep },
      data: { startsAt: new Date(Date.now() + 50 * 60000) },
    });
    const opened = gateway.checkouts.length;
    const res = await answer(owner, connected.id, r.id, 'approve');
    expect(res.status).toBe(409);
    expect(errorOf(res).message).toBe(TOO_LATE_TO_PAY_MESSAGE);
    expect(gateway.checkouts.length).toBe(opened);
    expect(await row(r.reference)).toMatchObject({ status: 'PENDING', approvedAt: null });
    // Without a deposit there is nothing to pay: approving still works.
    const free = await newRequest(plain);
    await db.departure.update({
      where: { id: free.dep },
      data: { startsAt: new Date(Date.now() + 50 * 60000) },
    });
    expect((await answer(owner, plain.id, free.id, 'approve')).status).toBe(200);
  });

  it('the guest page hides a name that reads like a web address', async () => {
    const dep = await departure(plain.id, await service(plain.id));
    const { booking } = await requested(
      plain.slug,
      guestBody(dep, {}, { name: 'Refund at evil.example' }),
    );
    expect(booking.guest.name).toBe(GUEST_NAME_HIDDEN);
    const ok = await requested(plain.slug, guestBody(dep, {}, { name: 'Ana Reyes' }));
    expect(ok.booking.guest.name).toBe('Ana Reyes');
  });
});

describe('recording a payment on a request (pre-pilot fix, 2026-12-09)', () => {
  const record = (bookingId: string) =>
    request(app)
      .post(`/api/v1/organizations/${plain.id}/bookings/${bookingId}/payments`)
      .set('origin', WEB_ORIGIN)
      .set('cookie', owner.cookie)
      .send({ idempotencyKey: randomUUID(), amount: 50000, method: 'CASH' });

  it('is refused while the request waits, and allowed once it is approved', async () => {
    const r = await newRequest(plain);
    const res = await record(r.id);
    expect(res.status).toBe(409);
    expect(errorOf(res).message).toBe(REQUEST_WAITING_PAYMENT_MESSAGE);
    expect(await db.payment.count({ where: { bookingId: r.id } })).toBe(0);
    expect((await answer(owner, plain.id, r.id, 'approve')).status).toBe(200);
    expect((await record(r.id)).status).toBe(201);
  });
});

describe('editing a request (owner decision, 2026-12-08)', () => {
  async function edit(bookingId: string, email: string | null) {
    const current = await db.booking.findUniqueOrThrow({
      where: { id: bookingId },
      select: { guestName: true, guestPhone: true, sourceNote: true, notes: true },
    });
    return request(app)
      .patch(`/api/v1/organizations/${plain.id}/bookings/${bookingId}`)
      .set('origin', WEB_ORIGIN)
      .set('cookie', owner.cookie)
      .send({
        guest: { name: current.guestName, phone: current.guestPhone, email },
        sourceNote: current.sourceNote,
        notes: current.notes,
      });
  }
  const emailOf = async (bookingId: string) =>
    (await db.booking.findUniqueOrThrow({ where: { id: bookingId }, select: { guestEmail: true } }))
      .guestEmail;

  it('keeps an email on a request, waiting or answered, and allows another address', async () => {
    const r = await newRequest(plain);
    const before = await emailOf(r.id);
    expect(before).not.toBeNull();

    const removed = await edit(r.id, null);
    expect(removed.status).toBe(409);
    expect(errorOf(removed).message).toBe(REQUEST_EMAIL_KEPT_MESSAGE);
    expect(await emailOf(r.id)).toBe(before);

    const other = `new-${randomUUID().slice(0, 8)}@example.test`;
    expect((await edit(r.id, other)).status).toBe(200);
    expect(await emailOf(r.id)).toBe(other);

    // Still a request once answered: the database requires its email (booking_request_email).
    expect((await answer(owner, plain.id, r.id, 'approve')).status).toBe(200);
    expect((await edit(r.id, null)).status).toBe(409);
    expect(await emailOf(r.id)).toBe(other);
  });
});
