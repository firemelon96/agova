import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import { createCredentialUser } from '@agova/auth';
import { createMemorySender } from '@agova/notifications';
import { paymentKeysKey, sealSecret } from '@agova/payments';
import {
  errorResponseSchema,
  guestBookingResponseSchema,
  publicCatalogResponseSchema,
  REQUEST_REPLY_HOURS,
} from '@agova/validation';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createBooking,
  DEPOSIT_UNAVAILABLE_MESSAGE,
  HOLD_COOLDOWN_MESSAGE,
  holdLimitMessage,
  REQUEST_CUTOFF_MESSAGE,
  REQUEST_EMAIL_MESSAGE,
} from '../../src/bookings/bookings';
import { createLogger } from '../../src/logger';
import { createOrganization } from '../../src/organizations/service';
import { secretKeyContext } from '../../src/payments/gateway';
import { HOLD_EXPIRED_REASON, REQUEST_EXPIRED_REASON, sweepHolds } from '../../src/payments/holds';
import { bookingLinkKey } from '../../src/public/bookings';
import { createBookingNotifier } from '../../src/public/notify';
import { buildTestApp, nextClientIp, TEST_PAYMENT_KEYS_SECRET, WEB_ORIGIN } from '../helpers';
import { integrationDb } from './db';

// On-request bookings (ADR-0004 decision 3) against real PostgreSQL: a guest's request holds its
// seats unpaid until the business answers, or expires.
const db = integrationDb();
const sender = createMemorySender();
const { app, gateway, auth } = buildTestApp({ db, emailSender: sender });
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

beforeAll(async () => {
  const email = `requests-owner-${tag}@example.test`;
  userEmails.push(email);
  staffId = (
    await createCredentialUser(auth, {
      email,
      password: `Pw-${randomUUID()}`,
      name: 'Owner',
      emailVerified: true,
    })
  ).id;
  connected = await org('rq', true);
  plain = await org('rp', false);
});

afterAll(async () => {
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
