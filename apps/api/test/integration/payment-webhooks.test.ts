import { createHmac, randomUUID } from 'node:crypto';
import { createCredentialUser } from '@agova/auth';
import { paymentKeysKey, sealSecret } from '@agova/payments';
import { errorResponseSchema, guestBookingResponseSchema } from '@agova/validation';
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cancelBooking, getBooking } from '../../src/bookings/bookings';
import { createOrganization } from '../../src/organizations/service';
import { secretKeyContext, webhookSecretContext } from '../../src/payments/gateway';
import { LATE_CONFIRMATION_REASON } from '../../src/payments/webhooks';
import { buildTestApp, nextClientIp, TEST_PAYMENT_KEYS_SECRET, WEB_ORIGIN } from '../helpers';
import { integrationDb } from './db';

// PayMongo webhooks (ADR-0005 part 5) against real PostgreSQL: signatures, events once,
// confirmation, late payments, and tenant isolation. Bookings come from the public page with the
// stand-in PayMongo of part 4.
const db = integrationDb();
const built = buildTestApp({ db });
const { app, gateway, emails, logs } = built;
const keysKey = paymentKeysKey(TEST_PAYMENT_KEYS_SECRET);
const tag = randomUUID();
const short = tag.slice(0, 8);
const DAY = 86400000;
const userEmails: string[] = [];
const orgIds: string[] = [];

interface Org {
  id: string;
  slug: string;
  secret: string;
  ownerEmail: string;
  ownerId: string;
}
let orgA: Org;
let orgB: Org;
let bare: { id: string };

async function org(prefix: string): Promise<Org> {
  const ownerEmail = `hook-${prefix}-${tag}@example.test`;
  userEmails.push(ownerEmail);
  const ownerId = (
    await createCredentialUser(built.auth, {
      email: ownerEmail,
      password: `Pw-${randomUUID()}`,
      name: `Owner ${prefix}`,
      emailVerified: true,
    })
  ).id;
  const slug = `${prefix}-${short}`;
  const { id } = await createOrganization(db, {
    name: `Hooks ${prefix} ${tag}`,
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
  return { id, slug, secret, ownerEmail, ownerId };
}

async function pendingBooking(o: Org, capacity = 10, guestEmail?: string) {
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
  const departure = await db.departure.create({
    data: {
      organizationId: o.id,
      serviceId: service.id,
      startsAt: new Date(Date.now() + 7 * DAY),
      capacity,
    },
  });
  const res = await request(app)
    .post(`/api/v1/public/organizations/${o.slug}/bookings`)
    .set('origin', WEB_ORIGIN)
    .set('x-forwarded-for', nextClientIp())
    .send({
      idempotencyKey: randomUUID(),
      departureId: departure.id,
      adults: 2,
      guest: {
        name: 'Ana Reyes',
        phone: '0917 123 4567',
        ...(guestEmail ? { email: guestEmail } : {}),
      },
    });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const view = guestBookingResponseSchema.parse(res.body);
  const row = await db.booking.findUniqueOrThrow({
    where: { reference: view.booking.reference },
    include: { payments: true },
  });
  return {
    id: row.id,
    reference: row.reference,
    token: view.token,
    departureId: departure.id,
    checkoutId: row.payments[0]!.providerReference!,
    // 2 adults: 300,000.00; 30% is 90,000.00.
    deposit: 90000,
  };
}

function paidEvent(
  checkoutId: string,
  {
    id = `evt_${randomUUID()}`,
    amount = 90000,
    currency = 'PHP',
    livemode = false,
    type = 'checkout_session.payment.paid',
    status = 'paid',
    paymentId = `pay_${short}`,
    paidAt = 1765000000,
    withPayment = true,
  } = {},
) {
  return JSON.stringify({
    data: {
      id,
      type: 'event',
      attributes: {
        type,
        livemode,
        data: {
          id: checkoutId,
          type: 'checkout_session',
          attributes: {
            metadata: {},
            payments: withPayment
              ? [
                  {
                    id: paymentId,
                    type: 'payment',
                    attributes: {
                      amount,
                      currency,
                      status,
                      paid_at: paidAt,
                      source: { type: 'gcash' },
                    },
                  },
                ]
              : [],
          },
        },
      },
    },
  });
}

const sign = (secret: string, body: string) =>
  createHmac('sha256', secret).update(body).digest('hex');
const signTimestamped = (secret: string, body: string, t = 1765000000) =>
  `t=${t},te=${createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')},li=`;

function deliver(orgId: string, body: string, signature?: string, target: Express = app) {
  const req = request(target)
    .post(`/api/v1/webhooks/paymongo/${orgId}`)
    .set('content-type', 'application/json');
  return (signature === undefined ? req : req.set('paymongo-signature', signature)).send(body);
}

async function state(bookingId: string) {
  const row = await db.booking.findUniqueOrThrow({
    where: { id: bookingId },
    select: {
      status: true,
      holdExpiresAt: true,
      payments: { select: { status: true, method: true, receivedAt: true, reference: true } },
      statusChanges: { select: { toStatus: true, reason: true }, orderBy: { createdAt: 'asc' } },
    },
  });
  return row;
}
const seatsOf = async (id: string) =>
  (await db.departure.findUniqueOrThrow({ where: { id }, select: { seatsTaken: true } }))
    .seatsTaken;
const sentTo = (email: string) => emails.sent.filter((m) => m.to === email).length;

beforeAll(async () => {
  [orgA, orgB] = await Promise.all([org('wa'), org('wb')]);
  const ownerEmail = `hook-bare-${tag}@example.test`;
  userEmails.push(ownerEmail);
  const ownerId = (
    await createCredentialUser(built.auth, {
      email: ownerEmail,
      password: `Pw-${randomUUID()}`,
      name: 'Owner',
      emailVerified: true,
    })
  ).id;
  bare = await createOrganization(db, {
    name: `Hooks bare ${tag}`,
    timezone: 'UTC',
    ownerUserId: ownerId,
  });
  orgIds.push(bare.id);
});

afterAll(async () => {
  await db.payment.deleteMany({ where: { organizationId: { in: orgIds } } });
  await db.booking.deleteMany({ where: { organizationId: { in: orgIds } } });
  await db.organization.deleteMany({ where: { id: { in: orgIds } } });
  await db.user.deleteMany({ where: { email: { in: userEmails } } });
  await db.$disconnect();
});

describe('a paid checkout', () => {
  it('emails the guest their confirmation once the deposit is paid, not while it is held (owner decisions, 2026-12-08)', async () => {
    const guestEmail = `webhook-guest-${short}@example.test`;
    const b = await pendingBooking(orgA, 10, guestEmail);
    await new Promise((r) => setTimeout(r, 200));
    expect(sentTo(guestEmail)).toBe(0);
    const body = paidEvent(b.checkoutId);
    expect((await deliver(orgA.id, body, sign(orgA.secret, body))).status).toBe(200);
    await expect.poll(() => sentTo(guestEmail)).toBe(1);
    const message = emails.sent.find((m) => m.to === guestEmail)!;
    expect(message.subject).toContain(`Booking confirmed:`);
    expect(message.text).toContain('Paid: PHP 900.00');
    expect(message.text.split('\n')).toContain(
      `${WEB_ORIGIN}/b/${orgA.slug}/bookings/${b.reference}?t=${encodeURIComponent(b.token)}`,
    );
    // The same event again confirms nothing new and sends nothing more.
    expect((await deliver(orgA.id, body, sign(orgA.secret, body))).status).toBe(200);
    await new Promise((r) => setTimeout(r, 200));
    expect(sentTo(guestEmail)).toBe(1);
  });

  it('confirms the booking, records the payment and tells the business once', async () => {
    const b = await pendingBooking(orgA);
    const before = sentTo(orgA.ownerEmail);
    const body = paidEvent(b.checkoutId);
    const res = await deliver(orgA.id, body, sign(orgA.secret, body));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ received: true });

    const after = await state(b.id);
    expect(after.status).toBe('CONFIRMED');
    expect(after.holdExpiresAt).toBeNull();
    expect(after.payments).toEqual([
      {
        status: 'SUCCEEDED',
        method: 'GCASH',
        receivedAt: new Date(1765000000 * 1000),
        reference: `pay_${short}`,
      },
    ]);
    expect(after.statusChanges.map((c) => c.toStatus)).toEqual(['PENDING', 'CONFIRMED']);
    const stored = await db.webhookEvent.findMany({ where: { organizationId: orgA.id } });
    expect(stored.at(-1)?.processedAt).not.toBeNull();

    await expect.poll(() => sentTo(orgA.ownerEmail)).toBe(before + 1);

    // The guest sees it paid; the deposit is off what is left to pay.
    const view = guestBookingResponseSchema.parse(
      (
        await request(app)
          .get(`/api/v1/public/organizations/${orgA.slug}/bookings/${b.reference}`)
          .query({ t: b.token })
      ).body,
    ).booking;
    expect(view.status).toBe('CONFIRMED');
    expect(view.deposit).toMatchObject({ amount: 90000, paid: true, payUrl: null });
    expect(view.toPayAmount).toBe(300000 - 90000);

    // The same event again, even at once twice: nothing changes, no second email.
    const repeats = await Promise.all([
      deliver(orgA.id, body, sign(orgA.secret, body)),
      deliver(orgA.id, body, sign(orgA.secret, body)),
    ]);
    expect(repeats.map((r) => r.status)).toEqual([200, 200]);
    expect(await state(b.id)).toEqual(after);
    const eventId = (JSON.parse(body) as { data: { id: string } }).data.id;
    const duplicates = logs()
      .split('\n')
      .filter((line) => line.includes(eventId) && line.includes('"outcome":"DUPLICATE"'));
    expect(duplicates).toHaveLength(2);
    await new Promise((r) => setTimeout(r, 100));
    expect(sentTo(orgA.ownerEmail)).toBe(before + 1);
  });

  it('accepts the timestamped signature, comparing the test part for a test account', async () => {
    const b = await pendingBooking(orgA);
    const body = paidEvent(b.checkoutId);
    const t = 1765000000;
    const liveOnly = `t=${t},te=,li=${createHmac('sha256', orgA.secret).update(`${t}.${body}`).digest('hex')}`;
    expect((await deliver(orgA.id, body, liveOnly)).status).toBe(401);
    expect((await state(b.id)).status).toBe('PENDING');
    expect((await deliver(orgA.id, body, signTimestamped(orgA.secret, body))).status).toBe(200);
    expect((await state(b.id)).status).toBe('CONFIRMED');
  });

  it('confirms when two different events report the same payment, recording it once', async () => {
    const b = await pendingBooking(orgA);
    const before = sentTo(orgA.ownerEmail);
    const one = paidEvent(b.checkoutId);
    const two = paidEvent(b.checkoutId);
    await Promise.all([
      deliver(orgA.id, one, sign(orgA.secret, one)),
      deliver(orgA.id, two, sign(orgA.secret, two)),
    ]);
    const after = await state(b.id);
    expect(after.status).toBe('CONFIRMED');
    expect(after.payments.filter((p) => p.status === 'SUCCEEDED')).toHaveLength(1);
    expect(after.statusChanges.map((c) => c.toStatus)).toEqual(['PENDING', 'CONFIRMED']);

    // A later event that disagrees on the details does not rewrite the recorded payment.
    const three = paidEvent(b.checkoutId, { paymentId: `pay_other_${short}`, paidAt: 1765009999 });
    expect((await deliver(orgA.id, three, sign(orgA.secret, three))).status).toBe(200);
    expect(await state(b.id)).toEqual(after);
    expect(logs()).toContain('"outcome":"ALREADY_PAID"');
    await expect.poll(() => sentTo(orgA.ownerEmail)).toBe(before + 1);
    await new Promise((r) => setTimeout(r, 100));
    expect(sentTo(orgA.ownerEmail)).toBe(before + 1);
  });
});

describe('what is refused or ignored', () => {
  it("refuses a missing, wrong or another organization's signature, storing nothing", async () => {
    const b = await pendingBooking(orgA);
    const body = paidEvent(b.checkoutId);
    for (const signature of [
      undefined,
      'f'.repeat(64),
      sign(orgB.secret, body),
      sign(orgA.secret, `${body} `),
    ]) {
      const res = await deliver(orgA.id, body, signature);
      expect(res.status).toBe(401);
    }
    expect((await state(b.id)).status).toBe('PENDING');
    expect(logs()).toContain('"event":"webhook.bad_signature"');
  });

  it('answers an organization without PayMongo like a bad signature, and 404 a malformed address', async () => {
    const body = paidEvent('cs_x');
    const refused = await deliver(orgA.id, body, 'f'.repeat(64));
    for (const id of [bare.id, randomUUID()]) {
      const res = await deliver(id, body, sign(orgA.secret, body));
      expect(res.status).toBe(401);
      expect(errorResponseSchema.parse(res.body).error.message).toBe(
        errorResponseSchema.parse(refused.body).error.message,
      );
    }
    expect((await deliver('not-a-uuid', body, sign(orgA.secret, body))).status).toBe(404);
  });

  it("takes a connection's webhook only at its own address, with its token (security review, 2026-12-18)", async () => {
    const o = await org('tok');
    const token = 'T0k3n_-abcdefghijklmnopqrstuvwxy';
    await db.organizationGateway.update({
      where: { organizationId: o.id },
      data: { webhookToken: token },
    });
    const b = await pendingBooking(o);
    const body = paidEvent(b.checkoutId);
    const signature = sign(o.secret, body);
    // Without the token, or with an earlier connection's: answered like a bad signature.
    for (const address of [o.id, `${o.id}/${'x'.repeat(32)}`]) {
      const res = await deliver(address, body, signature);
      expect(res.status).toBe(401);
      expect(errorResponseSchema.parse(res.body).error.message).toBe('Invalid signature');
    }
    // Not a token at all: not an address.
    for (const bad of ['short', `${token}x`, `${token.slice(1)}!`]) {
      expect((await deliver(`${o.id}/${bad}`, body, signature)).status).toBe(404);
    }
    expect((await state(b.id)).status).toBe('PENDING');
    expect((await deliver(`${o.id}/${token}`, body, signature)).status).toBe(200);
    expect((await state(b.id)).status).toBe('CONFIRMED');
  });

  it('handles the same event id at two organizations sharing one PayMongo account', async () => {
    const b = await pendingBooking(orgA);
    const body = paidEvent(b.checkoutId);
    // Organization B's address receives it first: not its checkout, so nothing changes there.
    expect((await deliver(orgB.id, body, sign(orgB.secret, body))).status).toBe(200);
    expect((await state(b.id)).status).toBe('PENDING');
    // Organization A's delivery of the same event still confirms A's booking.
    expect((await deliver(orgA.id, body, sign(orgA.secret, body))).status).toBe(200);
    expect((await state(b.id)).status).toBe('CONFIRMED');
  });

  it("never touches another organization's booking, even with a valid signature", async () => {
    const b = await pendingBooking(orgA);
    // Organization B's own account reports organization A's checkout id.
    const body = paidEvent(b.checkoutId);
    const res = await deliver(orgB.id, body, sign(orgB.secret, body));
    expect(res.status).toBe(200);
    const after = await state(b.id);
    expect(after.status).toBe('PENDING');
    expect(after.payments[0]!.status).toBe('PENDING');
    expect(logs()).toContain('"outcome":"UNKNOWN_CHECKOUT"');
  });

  it('changes nothing when the amount or currency differs', async () => {
    const b = await pendingBooking(orgA);
    for (const change of [{ amount: 89999 }, { amount: 90001 }, { currency: 'USD' }]) {
      const body = paidEvent(b.checkoutId, change);
      expect((await deliver(orgA.id, body, sign(orgA.secret, body))).status).toBe(200);
    }
    const after = await state(b.id);
    expect(after.status).toBe('PENDING');
    expect(after.payments[0]!.status).toBe('PENDING');
    expect(logs()).toContain('"outcome":"AMOUNT_MISMATCH"');
  });

  it('ignores a live event for a test account, other event types, and unpaid payments', async () => {
    const b = await pendingBooking(orgA);
    const before = await db.webhookEvent.count({ where: { organizationId: orgA.id } });
    const live = paidEvent(b.checkoutId, { livemode: true });
    expect((await deliver(orgA.id, live, sign(orgA.secret, live))).status).toBe(200);
    expect(await db.webhookEvent.count({ where: { organizationId: orgA.id } })).toBe(before);
    for (const change of [{ type: 'payment.failed' }, { status: 'failed' }]) {
      const body = paidEvent(b.checkoutId, change);
      expect((await deliver(orgA.id, body, sign(orgA.secret, body))).status).toBe(200);
    }
    expect((await state(b.id)).status).toBe('PENDING');
    expect(await db.webhookEvent.count({ where: { organizationId: orgA.id } })).toBe(before + 2);
  });

  it('asks PayMongo when a paid event comes without its payment, and confirms if it is paid', async () => {
    // Seen with real test keys (2026-12-07): the hold sweep confirmed that booking 12 minutes later.
    const b = await pendingBooking(orgA);
    const before = sentTo(orgA.ownerEmail);
    gateway.pay(b.checkoutId, { id: `pay_asked_${short}`, method: 'QRPH' });
    const body = paidEvent(b.checkoutId, { withPayment: false });
    expect((await deliver(orgA.id, body, sign(orgA.secret, body))).status).toBe(200);
    const after = await state(b.id);
    expect(after.status).toBe('CONFIRMED');
    expect(after.payments).toMatchObject([
      { status: 'SUCCEEDED', method: 'QRPH', reference: `pay_asked_${short}` },
    ]);
    const eventId = (JSON.parse(body) as { data: { id: string } }).data.id;
    const lines = logs()
      .split('\n')
      .filter((line) => line.includes(eventId));
    expect(
      lines.some((l) => l.includes('"webhook.checkout_read"') && l.includes('"paid":true')),
    ).toBe(true);
    expect(lines.some((l) => l.includes('"outcome":"CONFIRMED"'))).toBe(true);
    await expect.poll(() => sentTo(orgA.ownerEmail)).toBe(before + 1);
  });

  it('keeps the booking pending when PayMongo says unpaid or cannot be asked, storing the event', async () => {
    const unpaid = await pendingBooking(orgA);
    const body = paidEvent(unpaid.checkoutId, { withPayment: false });
    expect((await deliver(orgA.id, body, sign(orgA.secret, body))).status).toBe(200);
    expect((await state(unpaid.id)).status).toBe('PENDING');

    const down = await pendingBooking(orgA);
    gateway.pay(down.checkoutId);
    gateway.fail.getCheckout = 'UNAVAILABLE';
    try {
      const again = paidEvent(down.checkoutId, { withPayment: false });
      expect((await deliver(orgA.id, again, sign(orgA.secret, again))).status).toBe(200);
      // Still pending: the hold sweep asks PayMongo again before releasing the seats.
      expect((await state(down.id)).status).toBe('PENDING');
      const eventId = (JSON.parse(again) as { data: { id: string } }).data.id;
      expect(await db.webhookEvent.count({ where: { organizationId: orgA.id, eventId } })).toBe(1);
      expect(
        logs()
          .split('\n')
          .some((l) => l.includes(eventId) && l.includes('"webhook.checkout_read_failed"')),
      ).toBe(true);
    } finally {
      delete gateway.fail.getCheckout;
    }
  });

  it('asks PayMongo once per new event, only for its own unpaid checkout, and never waits long', async () => {
    const original = gateway.client.getCheckout.bind(gateway.client);
    let calls = 0;
    let hang = false;
    gateway.client.getCheckout = (key, id) => {
      calls += 1;
      return hang ? new Promise(() => undefined) : original(key, id);
    };
    try {
      const b = await pendingBooking(orgA);
      const body = paidEvent(b.checkoutId, { withPayment: false });
      expect((await deliver(orgA.id, body, sign(orgA.secret, body))).status).toBe(200);
      expect(calls).toBe(1);
      // The same event again: a duplicate, no call with the business's key.
      expect((await deliver(orgA.id, body, sign(orgA.secret, body))).status).toBe(200);
      expect(calls).toBe(1);
      // A checkout this organization has no attempt for: no call.
      const madeUp = paidEvent(`cs_made_up_${short}`, { withPayment: false });
      expect((await deliver(orgA.id, madeUp, sign(orgA.secret, madeUp))).status).toBe(200);
      expect(calls).toBe(1);
      // PayMongo silent: answered within the read's limit, the booking left to the hold sweep.
      hang = true;
      const slow = paidEvent(b.checkoutId, { withPayment: false });
      const started = Date.now();
      expect((await deliver(orgA.id, slow, sign(orgA.secret, slow))).status).toBe(200);
      expect(Date.now() - started).toBeLessThan(8000);
      expect(calls).toBe(2);
      expect((await state(b.id)).status).toBe('PENDING');
    } finally {
      gateway.client.getCheckout = original;
    }
  }, 15_000);

  it("asks only with the organization's own key: another's paid checkout is never applied", async () => {
    const theirs = await pendingBooking(orgB);
    gateway.pay(theirs.checkoutId);
    // Signed by A, naming B's checkout: A's key cannot read it, and A has no such payment.
    const body = paidEvent(theirs.checkoutId, { withPayment: false });
    expect((await deliver(orgA.id, body, sign(orgA.secret, body))).status).toBe(200);
    expect((await state(theirs.id)).status).toBe('PENDING');
  });

  it('answers 200 to a signed body it cannot read (logged as an error), and 413 to an oversized one', async () => {
    // Refusing would only bring the same bytes back, and get the webhook disabled.
    const before = await db.webhookEvent.count({ where: { organizationId: orgA.id } });
    for (const body of ['not json', '{"data":{}}']) {
      expect((await deliver(orgA.id, body, sign(orgA.secret, body))).status).toBe(200);
    }
    expect(await db.webhookEvent.count({ where: { organizationId: orgA.id } })).toBe(before);
    expect(logs()).toContain('"event":"webhook.unreadable"');
    const huge = `{"x":"${'a'.repeat(300 * 1024)}"}`;
    expect((await deliver(orgA.id, huge, sign(orgA.secret, huge))).status).toBe(413);
  });

  it('never applies events of a test account on a live-keys-only server', async () => {
    // orgA's account is in test mode; a production server takes live keys only (ADR-0005).
    const live = buildTestApp({ db, liveKeysOnly: true, gateway });
    const b = await pendingBooking(orgA);
    const before = await db.webhookEvent.count({ where: { organizationId: orgA.id } });
    const body = paidEvent(b.checkoutId);
    const res = await deliver(orgA.id, body, sign(orgA.secret, body), live.app);
    expect(res.status).toBe(200);
    expect((await state(b.id)).status).toBe('PENDING');
    expect(await db.webhookEvent.count({ where: { organizationId: orgA.id } })).toBe(before);
    expect(live.logs()).toContain('"event":"webhook.test_account_refused"');
    // A bad signature is still refused first.
    expect((await deliver(orgA.id, body, sign('wrong', body), live.app)).status).toBe(401);
  });

  it('answers 503 when payments are off on the server', async () => {
    const off = buildTestApp({ db, paymentsConfigured: false, gateway });
    const body = paidEvent('cs_x');
    expect((await deliver(orgA.id, body, sign(orgA.secret, body), off.app)).status).toBe(503);
  });
});

describe('late payments', () => {
  async function expire(b: Awaited<ReturnType<typeof pendingBooking>>) {
    // What the hold sweep (part 6) does: the booking expires and gives its seats back.
    await db.$transaction([
      db.booking.update({ where: { id: b.id }, data: { status: 'EXPIRED', holdExpiresAt: null } }),
      db.departure.update({ where: { id: b.departureId }, data: { seatsTaken: { decrement: 2 } } }),
      db.payment.updateMany({ where: { bookingId: b.id }, data: { status: 'EXPIRED' } }),
    ]);
  }

  it('takes the seats again when they are still free', async () => {
    const b = await pendingBooking(orgA);
    await expire(b);
    expect(await seatsOf(b.departureId)).toBe(0);
    const body = paidEvent(b.checkoutId);
    expect((await deliver(orgA.id, body, sign(orgA.secret, body))).status).toBe(200);
    const after = await state(b.id);
    expect(after.status).toBe('CONFIRMED');
    expect(after.statusChanges.at(-1)).toEqual({
      toStatus: 'CONFIRMED',
      reason: LATE_CONFIRMATION_REASON,
    });
    expect(after.payments[0]!.status).toBe('SUCCEEDED');
    expect(await seatsOf(b.departureId)).toBe(2);
  });

  it('keeps the booking expired, with the money owed back, when the seats were taken', async () => {
    // 4 seats: the party of 2 is within the limit for unpaid holds (half, ADR-0005).
    const b = await pendingBooking(orgA, 4);
    await expire(b);
    // Others took 3 of the 4 seats meanwhile: the party of 2 no longer fits.
    await db.departure.update({ where: { id: b.departureId }, data: { seatsTaken: 3 } });
    const body = paidEvent(b.checkoutId);
    expect((await deliver(orgA.id, body, sign(orgA.secret, body))).status).toBe(200);
    const after = await state(b.id);
    expect(after.status).toBe('EXPIRED');
    expect(after.payments[0]!.status).toBe('SUCCEEDED');
    expect(await seatsOf(b.departureId)).toBe(3);
    const detail = await getBooking(
      db,
      { id: orgA.id, timezone: 'Asia/Manila', currency: 'PHP' },
      b.id,
    );
    expect(detail.payment).toMatchObject({ amountDue: 0, paidAmount: 90000, status: 'OVERPAID' });
    expect(logs()).toContain('"outcome":"REFUND_DUE"');
  });

  it('takes a private trip again only while the departure is empty, and keeps it private', async () => {
    const make = async () => {
      const b = await pendingBooking(orgA);
      // A private booking whose hold ended: it held every seat, which went back with privacy.
      await db.booking.update({ where: { id: b.id }, data: { isPrivate: true, seatsHeld: 10 } });
      await db.$transaction([
        db.booking.update({
          where: { id: b.id },
          data: { status: 'EXPIRED', holdExpiresAt: null },
        }),
        db.departure.update({
          where: { id: b.departureId },
          data: { seatsTaken: 0, isPrivate: false },
        }),
        db.payment.updateMany({ where: { bookingId: b.id }, data: { status: 'EXPIRED' } }),
      ]);
      return b;
    };
    const departure = (id: string) =>
      db.departure.findUniqueOrThrow({
        where: { id },
        select: { seatsTaken: true, isPrivate: true },
      });

    const free = await make();
    let body = paidEvent(free.checkoutId);
    expect((await deliver(orgA.id, body, sign(orgA.secret, body))).status).toBe(200);
    expect((await state(free.id)).status).toBe('CONFIRMED');
    expect(await departure(free.departureId)).toEqual({ seatsTaken: 10, isPrivate: true });

    const joined = await make();
    await db.departure.update({ where: { id: joined.departureId }, data: { seatsTaken: 1 } });
    body = paidEvent(joined.checkoutId);
    expect((await deliver(orgA.id, body, sign(orgA.secret, body))).status).toBe(200);
    expect((await state(joined.id)).status).toBe('EXPIRED');
    expect(await departure(joined.departureId)).toEqual({ seatsTaken: 1, isPrivate: false });
  });

  it('keeps a cancelled booking cancelled, with the money owed back', async () => {
    const b = await pendingBooking(orgA);
    const organization = { id: orgA.id, timezone: 'Asia/Manila', currency: 'PHP' };
    await cancelBooking(db, organization, orgA.ownerId, b.id, 'Guest called');
    const body = paidEvent(b.checkoutId);
    expect((await deliver(orgA.id, body, sign(orgA.secret, body))).status).toBe(200);
    const after = await state(b.id);
    expect(after.status).toBe('CANCELLED');
    expect(after.payments[0]!.status).toBe('SUCCEEDED');
    expect((await getBooking(db, organization, b.id)).payment.status).toBe('OVERPAID');
    expect(await seatsOf(b.departureId)).toBe(0);
  });
});
