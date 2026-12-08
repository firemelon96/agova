import { createHmac, randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import { createCredentialUser } from '@agova/auth';
import { createMemorySender } from '@agova/notifications';
import { paymentKeysKey, sealSecret } from '@agova/payments';
import { guestBookingResponseSchema } from '@agova/validation';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cancelBooking, getBooking } from '../../src/bookings/bookings';
import { createLogger } from '../../src/logger';
import { createOrganization } from '../../src/organizations/service';
import { secretKeyContext, webhookSecretContext } from '../../src/payments/gateway';
import {
  HOLD_EXPIRED_REASON,
  startHoldSweeper,
  sweepHolds,
  type HoldSweepDeps,
} from '../../src/payments/holds';
import { bookingLinkKey } from '../../src/public/bookings';
import { createBookingNotifier } from '../../src/public/notify';
import { buildTestApp, nextClientIp, TEST_PAYMENT_KEYS_SECRET, WEB_ORIGIN } from '../helpers';
import { integrationDb } from './db';

// Hold expiry (ADR-0005 part 6) against real PostgreSQL, with the stand-in PayMongo: a hold
// that ended is settled with PayMongo before its seats go back.
const db = integrationDb();
const sender = createMemorySender();
const { app, gateway, auth } = buildTestApp({ db, emailSender: sender });
const keysKey = paymentKeysKey(TEST_PAYMENT_KEYS_SECRET);
const tag = randomUUID();
const short = tag.slice(0, 8);
const DAY = 86400000;
const userEmails: string[] = [];
const orgIds: string[] = [];
const lines: string[] = [];
const log = createLogger(
  { LOG_LEVEL: 'info' },
  new Writable({
    write(chunk: Buffer, _encoding, callback) {
      lines.push(chunk.toString());
      callback();
    },
  }),
);
const logs = () => lines.join('');
const notifier = createBookingNotifier({
  db,
  sender,
  webOrigin: WEB_ORIGIN,
  linkKey: bookingLinkKey('hold-expiry-test-link-secret'),
});
const deps: HoldSweepDeps = {
  db,
  client: gateway.client,
  keysKey,
  liveKeysOnly: false,
  notifier,
  log,
  organizationIds: orgIds,
};
const sweep = () => sweepHolds(deps);

interface Org {
  id: string;
  slug: string;
  secret: string;
  secretKey: string;
  ownerEmail: string;
  ownerId: string;
}
let orgA: Org;

async function org(prefix: string): Promise<Org> {
  const ownerEmail = `hold-${prefix}-${tag}@example.test`;
  userEmails.push(ownerEmail);
  const ownerId = (
    await createCredentialUser(auth, {
      email: ownerEmail,
      password: `Pw-${randomUUID()}`,
      name: `Owner ${prefix}`,
      emailVerified: true,
    })
  ).id;
  const slug = `${prefix}-${short}`;
  const { id } = await createOrganization(db, {
    name: `Holds ${prefix} ${tag}`,
    timezone: 'Asia/Manila',
    currency: 'PHP',
    slug,
    ownerUserId: ownerId,
  });
  orgIds.push(id);
  const secret = `whsk_${prefix}_${short}`;
  const secretKey = `sk_test_${prefix}${short}key`;
  await db.organizationGateway.create({
    data: {
      organizationId: id,
      provider: 'PAYMONGO',
      mode: 'TEST',
      publicKey: `pk_test_${prefix}${short}`,
      secretKeyCiphertext: sealSecret(keysKey, secretKey, secretKeyContext(id)),
      secretKeyLast4: secretKey.slice(-4),
      webhookId: `hook_${prefix}_${short}`,
      webhookSecretCiphertext: sealSecret(keysKey, secret, webhookSecretContext(id)),
    },
  });
  return { id, slug, secret, secretKey, ownerEmail, ownerId };
}

async function departureFor(o: Org, capacity = 10) {
  const service = await db.service.create({
    data: {
      organizationId: o.id,
      name: `Tour ${randomUUID().slice(0, 8)}`,
      status: 'PUBLISHED',
      durationMinutes: 480,
      defaultCapacity: 10,
      adultPrice: 150000,
      depositPercent: 30,
    },
  });
  return (
    await db.departure.create({
      data: {
        organizationId: o.id,
        serviceId: service.id,
        startsAt: new Date(Date.now() + 7 * DAY),
        capacity,
      },
    })
  ).id;
}

/** A guest's deposit booking (2 adults, deposit 90,000.00) through the public page. */
async function pendingBooking(o: Org, departureId?: string) {
  const departure = departureId ?? (await departureFor(o));
  const res = await request(app)
    .post(`/api/v1/public/organizations/${o.slug}/bookings`)
    .set('origin', WEB_ORIGIN)
    .set('x-forwarded-for', nextClientIp())
    .send({
      idempotencyKey: randomUUID(),
      departureId: departure,
      adults: 2,
      guest: { name: 'Ana Reyes', phone: '0917 123 4567' },
    });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const view = guestBookingResponseSchema.parse(res.body);
  const row = await db.booking.findUniqueOrThrow({
    where: { reference: view.booking.reference },
    include: { payments: true },
  });
  return {
    id: row.id,
    departureId: departure,
    checkoutId: row.payments[0]!.providerReference!,
  };
}
type Pending = Awaited<ReturnType<typeof pendingBooking>>;

/** The 15 minutes pass. */
const endHold = (b: Pending) =>
  db.booking.update({
    where: { id: b.id },
    data: { holdExpiresAt: new Date(Date.now() - 1000) },
  });

async function state(bookingId: string) {
  return db.booking.findUniqueOrThrow({
    where: { id: bookingId },
    select: {
      status: true,
      holdExpiresAt: true,
      seatsHeld: true,
      payments: { select: { status: true, method: true, checkoutUrl: true } },
      statusChanges: { select: { toStatus: true, reason: true }, orderBy: { createdAt: 'asc' } },
    },
  });
}
const seatsOf = async (id: string) =>
  (await db.departure.findUniqueOrThrow({ where: { id }, select: { seatsTaken: true } }))
    .seatsTaken;
const checkoutStatus = (id: string) => gateway.checkouts.find((c) => c.id === id)?.status;
const sentTo = (email: string) => sender.sent.filter((m) => m.to === email).length;

beforeAll(async () => {
  orgA = await org('ha');
});

afterAll(async () => {
  await db.payment.deleteMany({ where: { organizationId: { in: orgIds } } });
  await db.booking.deleteMany({ where: { organizationId: { in: orgIds } } });
  await db.organization.deleteMany({ where: { id: { in: orgIds } } });
  await db.user.deleteMany({ where: { email: { in: userEmails } } });
  await db.$disconnect();
});

describe('an ended hold', () => {
  it('is left alone while the hold lasts', async () => {
    const b = await pendingBooking(orgA);
    await sweep();
    expect((await state(b.id)).status).toBe('PENDING');
    expect(checkoutStatus(b.checkoutId)).toBe('active');
    expect(await seatsOf(b.departureId)).toBe(2);
  });

  it('closes its checkout at PayMongo, then expires and gives the seats back', async () => {
    const b = await pendingBooking(orgA);
    await endHold(b);
    const report = await sweep();
    expect(report.expired).toBeGreaterThanOrEqual(1);
    expect(checkoutStatus(b.checkoutId)).toBe('expired');
    expect(await state(b.id)).toEqual({
      status: 'EXPIRED',
      holdExpiresAt: null,
      // Kept: a late payment takes the same seats again (part 5).
      seatsHeld: 2,
      payments: [{ status: 'EXPIRED', method: null, checkoutUrl: null }],
      statusChanges: [
        { toStatus: 'PENDING', reason: null },
        { toStatus: 'EXPIRED', reason: HOLD_EXPIRED_REASON },
      ],
    });
    expect(await seatsOf(b.departureId)).toBe(0);
    // Nothing more to do on the next run.
    const again = await sweep();
    expect(await seatsOf(b.departureId)).toBe(0);
    expect(again.closed).toBe(0);
  });

  it('is confirmed when PayMongo says it was paid and no webhook came', async () => {
    const b = await pendingBooking(orgA);
    const before = sentTo(orgA.ownerEmail);
    gateway.pay(b.checkoutId);
    await endHold(b);
    const report = await sweep();
    expect(report.settled).toBeGreaterThanOrEqual(1);
    const after = await state(b.id);
    expect(after.status).toBe('CONFIRMED');
    expect(after.payments[0]).toMatchObject({ status: 'SUCCEEDED', method: 'GCASH' });
    expect(after.statusChanges.map((c) => c.toStatus)).toEqual(['PENDING', 'CONFIRMED']);
    expect(await seatsOf(b.departureId)).toBe(2);
    expect(sentTo(orgA.ownerEmail)).toBe(before + 1);
    await sweep();
    expect(await state(b.id)).toEqual(after);
    expect(sentTo(orgA.ownerEmail)).toBe(before + 1);
  });

  it("on a live-keys-only server, expires a test account's hold even when its checkout was paid", async () => {
    // orgA's account is in test mode: a test payment moves no money (ADR-0005).
    const b = await pendingBooking(orgA);
    gateway.pay(b.checkoutId);
    await endHold(b);
    await sweepHolds({ ...deps, liveKeysOnly: true });
    const after = await state(b.id);
    expect(after.status).toBe('EXPIRED');
    expect(after.payments).toEqual([{ status: 'EXPIRED', method: null, checkoutUrl: null }]);
    expect(await seatsOf(b.departureId)).toBe(0);
    expect(logs()).toContain('"event":"hold.test_payment_ignored"');
  });

  it('is kept while PayMongo cannot be reached, and released once it answers', async () => {
    const b = await pendingBooking(orgA);
    await endHold(b);
    gateway.fail.expireCheckout = 'UNAVAILABLE';
    try {
      const report = await sweep();
      expect(report.kept).toBeGreaterThanOrEqual(1);
      expect((await state(b.id)).status).toBe('PENDING');
      expect(await seatsOf(b.departureId)).toBe(2);
      expect(logs()).toContain('"event":"hold.kept"');
    } finally {
      delete gateway.fail.expireCheckout;
    }
    await sweep();
    expect((await state(b.id)).status).toBe('EXPIRED');
    expect(await seatsOf(b.departureId)).toBe(0);
  });

  it('is kept when PayMongo refuses to close it and then cannot say whether it was paid', async () => {
    const b = await pendingBooking(orgA);
    gateway.pay(b.checkoutId);
    await endHold(b);
    gateway.fail.getCheckout = 'UNAVAILABLE';
    try {
      await sweep();
      expect((await state(b.id)).status).toBe('PENDING');
    } finally {
      delete gateway.fail.getCheckout;
    }
    await sweep();
    expect((await state(b.id)).status).toBe('CONFIRMED');
  });

  it('is released unasked when the keys were revoked, and the open checkout is logged', async () => {
    const o = await org('hr');
    const b = await pendingBooking(o);
    await endHold(b);
    gateway.revoke(o.secretKey);
    await sweep();
    const after = await state(b.id);
    expect(after.status).toBe('EXPIRED');
    expect(after.payments).toEqual([{ status: 'EXPIRED', method: null, checkoutUrl: null }]);
    expect(await seatsOf(b.departureId)).toBe(0);
    expect(logs()).toContain('"event":"hold.expired_unasked"');
    expect(logs()).toContain('"event":"checkout.unclosable"');
  });

  it('is kept while a payment is under way, and moves behind the other holds', async () => {
    const b = await pendingBooking(orgA);
    gateway.startPaying(b.checkoutId);
    await endHold(b);
    const touched = async () =>
      (await db.booking.findUniqueOrThrow({ where: { id: b.id }, select: { updatedAt: true } }))
        .updatedAt;
    const before = await touched();
    await sweep();
    expect((await state(b.id)).status).toBe('PENDING');
    expect(await seatsOf(b.departureId)).toBe(2);
    expect((await touched()).getTime()).toBeGreaterThan(before.getTime());
    gateway.pay(b.checkoutId);
    await sweep();
    expect((await state(b.id)).status).toBe('CONFIRMED');
  });

  it('is released unasked when the account changed and PayMongo no longer knows its checkout', async () => {
    const o = await org('hx');
    const b = await pendingBooking(o);
    await endHold(b);
    // The owner connected another PayMongo account since.
    await db.organizationGateway.update({
      where: { organizationId: o.id },
      data: {
        secretKeyCiphertext: sealSecret(keysKey, `sk_test_other${short}`, secretKeyContext(o.id)),
      },
    });
    await sweep();
    const after = await state(b.id);
    expect(after.status).toBe('EXPIRED');
    expect(after.payments).toEqual([{ status: 'EXPIRED', method: null, checkoutUrl: null }]);
    expect(await seatsOf(b.departureId)).toBe(0);
    expect(logs()).toContain('"reason":"unknown_checkout"');
  });

  it('leaves a checkout paid with another amount for staff, holding its seats', async () => {
    const b = await pendingBooking(orgA);
    gateway.pay(b.checkoutId, { amount: 100 });
    await endHold(b);
    await sweep();
    const after = await state(b.id);
    expect(after.status).toBe('PENDING');
    expect(after.payments[0]!.status).toBe('PENDING');
    expect(await seatsOf(b.departureId)).toBe(2);
    expect(
      logs()
        .split('\n')
        .some((line) => line.includes(b.id) && line.includes('"outcome":"AMOUNT_MISMATCH"')),
    ).toBe(true);
  });

  it('stops between items when asked to', async () => {
    const b = await pendingBooking(orgA);
    await endHold(b);
    await sweepHolds({ ...deps, shouldStop: () => true });
    expect((await state(b.id)).status).toBe('PENDING');
    await sweep();
    expect((await state(b.id)).status).toBe('EXPIRED');
  });

  it('is released unasked when the account was disconnected', async () => {
    const o = await org('hd');
    const b = await pendingBooking(o);
    await endHold(b);
    await db.organizationGateway.delete({ where: { organizationId: o.id } });
    await sweep();
    expect((await state(b.id)).status).toBe('EXPIRED');
    expect(await seatsOf(b.departureId)).toBe(0);
  });

  it('gives its seats back once when several sweeps run at the same time', async () => {
    const departure = await departureFor(orgA);
    const ended = await pendingBooking(orgA, departure);
    await pendingBooking(orgA, departure);
    expect(await seatsOf(departure)).toBe(4);
    await endHold(ended);
    await Promise.all([sweep(), sweep(), sweep()]);
    expect((await state(ended.id)).status).toBe('EXPIRED');
    expect(await seatsOf(departure)).toBe(2);
  });

  it('is left alone when another sweep released it after this one listed it', async () => {
    const departure = await departureFor(orgA);
    const ended = await pendingBooking(orgA, departure);
    await pendingBooking(orgA, departure);
    await endHold(ended);
    // Another instance releases the hold between this sweep's list and its lock.
    let raced = false;
    const racing = db.$extends({
      query: {
        booking: {
          async findMany({ args, query }) {
            const result = await query(args);
            if (!raced) {
              raced = true;
              await sweep();
            }
            return result;
          },
        },
      },
    }) as unknown as typeof db;
    await sweepHolds({ ...deps, db: racing });
    expect(raced).toBe(true);
    expect((await state(ended.id)).status).toBe('EXPIRED');
    expect(await seatsOf(departure)).toBe(2);
  });

  it('is settled once when the sweep and the webhook race', async () => {
    for (let i = 0; i < 3; i += 1) {
      const b = await pendingBooking(orgA);
      const before = sentTo(orgA.ownerEmail);
      gateway.pay(b.checkoutId);
      await endHold(b);
      const checkout = gateway.checkouts.find((c) => c.id === b.checkoutId)!;
      const body = JSON.stringify({
        data: {
          id: `evt_${randomUUID()}`,
          type: 'event',
          attributes: {
            type: 'checkout_session.payment.paid',
            livemode: false,
            data: {
              id: b.checkoutId,
              type: 'checkout_session',
              attributes: {
                payments: [
                  {
                    id: checkout.payment!.id,
                    type: 'payment',
                    attributes: {
                      amount: 90000,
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
      const [, hook] = await Promise.all([
        sweep(),
        request(app)
          .post(`/api/v1/webhooks/paymongo/${orgA.id}`)
          .set('content-type', 'application/json')
          .set('paymongo-signature', createHmac('sha256', orgA.secret).update(body).digest('hex'))
          .send(body),
      ]);
      expect(hook.status).toBe(200);
      const after = await state(b.id);
      expect(after.status).toBe('CONFIRMED');
      expect(after.payments.filter((p) => p.status === 'SUCCEEDED')).toHaveLength(1);
      expect(after.statusChanges.map((c) => c.toStatus)).toEqual(['PENDING', 'CONFIRMED']);
      expect(await seatsOf(b.departureId)).toBe(2);
      await expect.poll(() => sentTo(orgA.ownerEmail)).toBe(before + 1);
      await new Promise((r) => setTimeout(r, 100));
      expect(sentTo(orgA.ownerEmail)).toBe(before + 1);
    }
  });
});

describe('checkouts of ended attempts', () => {
  const organization = () => ({ id: orgA.id, timezone: 'Asia/Manila', currency: 'PHP' });

  it('closes the checkout of a cancelled booking', async () => {
    const b = await pendingBooking(orgA);
    await cancelBooking(db, organization(), orgA.ownerId, b.id, 'Guest called');
    expect(checkoutStatus(b.checkoutId)).toBe('active');
    const report = await sweep();
    expect(report.closed).toBeGreaterThanOrEqual(1);
    expect(checkoutStatus(b.checkoutId)).toBe('expired');
    const after = await state(b.id);
    expect(after.status).toBe('CANCELLED');
    expect(after.payments).toEqual([{ status: 'CANCELLED', method: null, checkoutUrl: null }]);
  });

  it('records a payment made before the checkout closed, owed back on a cancelled booking', async () => {
    const b = await pendingBooking(orgA);
    await cancelBooking(db, organization(), orgA.ownerId, b.id, 'Guest called');
    gateway.pay(b.checkoutId);
    await sweep();
    const after = await state(b.id);
    expect(after.status).toBe('CANCELLED');
    expect(after.payments).toEqual([{ status: 'SUCCEEDED', method: 'GCASH', checkoutUrl: null }]);
    expect((await getBooking(db, organization(), b.id)).payment.status).toBe('OVERPAID');
    expect(await seatsOf(b.departureId)).toBe(0);
    expect(logs()).toContain('"outcome":"REFUND_DUE"');
  });

  it('on a live-keys-only server, records no test payment on an ended attempt, and stops asking', async () => {
    const b = await pendingBooking(orgA);
    await cancelBooking(db, organization(), orgA.ownerId, b.id, 'Guest called');
    gateway.pay(b.checkoutId);
    await sweepHolds({ ...deps, liveKeysOnly: true });
    const after = await state(b.id);
    expect(after.status).toBe('CANCELLED');
    expect(after.payments).toEqual([{ status: 'CANCELLED', method: null, checkoutUrl: null }]);
    expect(logs()).toContain('"event":"checkout.test_payment_ignored"');
  });

  it('retries a checkout PayMongo could not close', async () => {
    const b = await pendingBooking(orgA);
    await cancelBooking(db, organization(), orgA.ownerId, b.id, 'Guest called');
    gateway.fail.expireCheckout = 'UNAVAILABLE';
    try {
      await sweep();
      expect((await state(b.id)).payments[0]!.checkoutUrl).not.toBeNull();
    } finally {
      delete gateway.fail.expireCheckout;
    }
    await sweep();
    expect(checkoutStatus(b.checkoutId)).toBe('expired');
    expect((await state(b.id)).payments[0]!.checkoutUrl).toBeNull();
  });
});

describe('the sweeper', () => {
  it('runs on its interval and stops cleanly', async () => {
    const b = await pendingBooking(orgA);
    await endHold(b);
    const sweeper = startHoldSweeper(deps, 20);
    try {
      await expect.poll(async () => (await state(b.id)).status, { timeout: 5000 }).toBe('EXPIRED');
    } finally {
      await sweeper.stop();
    }
  });
});
