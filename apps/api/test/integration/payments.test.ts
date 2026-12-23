import { randomUUID } from 'node:crypto';
import { createCredentialUser } from '@agova/auth';
import {
  bookingResponseSchema,
  bookingsResponseSchema,
  errorResponseSchema,
  PAYMENTS_PER_BOOKING_MAX,
  type BookingDetail,
} from '@agova/validation';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createOrganization } from '../../src/organizations/service';
import { buildTestApp, nextClientIp, WEB_ORIGIN } from '../helpers';
import { integrationDb } from './db';

// Recorded payments and refunds (ADR-0004 rule 7, booking slice 1, part 6) against real
// PostgreSQL. Staff record payments; owners and admins void and refund.
//   Org A (Asia/Manila, PHP): owner, admin, staff.   Org B: ownerB.
const db = integrationDb();
const { app, auth } = buildTestApp({ db });
const tag = randomUUID();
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

let owner: Person, admin: Person, staff: Person, ownerB: Person;
let orgA: string, orgB: string;

beforeAll(async () => {
  [owner, admin, staff, ownerB] = (await Promise.all(
    ['owner', 'admin', 'staff', 'ownerb'].map(person),
  )) as [Person, Person, Person, Person];
  orgA = (
    await createOrganization(db, {
      name: `A ${tag}`,
      timezone: 'Asia/Manila',
      ownerUserId: owner.id,
    })
  ).id;
  orgB = (
    await createOrganization(db, { name: `B ${tag}`, timezone: 'UTC', ownerUserId: ownerB.id })
  ).id;
  orgIds.push(orgA, orgB);
  await db.membership.createMany({
    data: [
      { organizationId: orgA, userId: admin.id, role: 'ADMIN' },
      { organizationId: orgA, userId: staff.id, role: 'STAFF' },
    ],
  });
});

afterAll(async () => {
  // Payments keep their bookings and bookings their departures (ON DELETE RESTRICT).
  await db.payment.deleteMany({ where: { organizationId: { in: orgIds } } });
  await db.booking.deleteMany({ where: { organizationId: { in: orgIds } } });
  await db.organization.deleteMany({ where: { id: { in: orgIds } } });
  await db.user.deleteMany({ where: { email: { in: userEmails } } });
  await db.$disconnect();
});

const base = (org: string) => `/api/v1/organizations/${org}/bookings`;

function post(who: Person, path: string, body: object, org = orgA) {
  return request(app)
    .post(`${base(org)}${path}`)
    .set('origin', WEB_ORIGIN)
    .set('cookie', who.cookie)
    .send(body);
}
function errorOf(res: request.Response) {
  return errorResponseSchema.parse(res.body).error;
}
function detail(res: request.Response): BookingDetail {
  return bookingResponseSchema.parse(res.body).booking;
}

/** A confirmed booking of 2 adults at 1,400.00 plus a 200.00 fee each paid on the day: 3,200.00. */
async function newBooking(org = orgA, who = staff): Promise<BookingDetail> {
  const service = await db.service.create({
    data: {
      organizationId: org,
      name: `Tour ${randomUUID().slice(0, 8)}`,
      status: 'PUBLISHED',
      durationMinutes: 480,
      defaultCapacity: 10,
      adultPrice: 140000,
      fees: { create: [{ name: 'Env fee', amount: 20000, collection: 'PAY_ON_DAY', position: 0 }] },
    },
  });
  const departure = await db.departure.create({
    data: {
      organizationId: org,
      serviceId: service.id,
      startsAt: new Date(Date.now() + 7 * 86400000),
      capacity: 10,
    },
  });
  const res = await post(
    who,
    '',
    {
      idempotencyKey: randomUUID(),
      departureId: departure.id,
      adults: 2,
      source: 'WALK_IN',
      guest: { name: 'Juan Dela Cruz', phone: '0917 123 4567' },
    },
    org,
  );
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return detail(res);
}

function payment(extra: object = {}) {
  return { idempotencyKey: randomUUID(), amount: 100000, method: 'GCASH', ...extra };
}

describe('recording payments', () => {
  it('records payments by any role and keeps the balance', async () => {
    const b = await newBooking();
    expect(b.price.totalAmount).toBe(320000);
    expect(b.payment).toEqual({
      amountDue: 320000,
      paidAmount: 0,
      refundedAmount: 0,
      balanceAmount: 320000,
      status: 'UNPAID',
    });

    const res = await post(
      staff,
      `/${b.id}/payments`,
      payment({ reference: ' 1012 345 678 ', note: 'Deposit' }),
    );
    expect(res.status).toBe(201);
    const after = detail(res);
    expect(after.payment).toMatchObject({
      paidAmount: 100000,
      balanceAmount: 220000,
      status: 'PARTIAL',
    });
    expect(after.payments).toHaveLength(1);
    const [p] = after.payments;
    expect(p).toMatchObject({
      kind: 'PAYMENT',
      status: 'SUCCEEDED',
      provider: 'MANUAL',
      method: 'GCASH',
      amount: 100000,
      currency: 'PHP',
      reference: '1012 345 678',
      note: 'Deposit',
      recordedBy: { id: staff.id, name: 'staff Person' },
      voided: null,
    });
    expect(Math.abs(Date.parse(p?.receivedAt ?? '') - Date.now())).toBeLessThan(60000);

    const rest = detail(
      await post(owner, `/${b.id}/payments`, payment({ amount: 220000, method: 'CASH' })),
    );
    expect(rest.payment).toMatchObject({ paidAmount: 320000, balanceAmount: 0, status: 'PAID' });
    const over = detail(
      await post(admin, `/${b.id}/payments`, payment({ amount: 5000, method: 'CASH' })),
    );
    expect(over.payment).toMatchObject({ balanceAmount: -5000, status: 'OVERPAID' });

    const list = bookingsResponseSchema.parse(
      (
        await request(app)
          .get(base(orgA))
          .query({ from: b.departure!.localDate, to: b.departure!.localDate })
          .set('cookie', staff.cookie)
      ).body,
    );
    expect(list.bookings.find((x) => x.id === b.id)?.payment).toMatchObject({
      paidAmount: 325000,
      status: 'OVERPAID',
    });
  });

  it('takes a received time up to a year back, never ahead', async () => {
    const b = await newBooking();
    const yesterday = new Date(Date.now() - 86400000).toISOString();
    const ok = detail(await post(staff, `/${b.id}/payments`, payment({ receivedAt: yesterday })));
    expect(ok.payments[0]?.receivedAt).toBe(yesterday);
    const manila = await post(
      staff,
      `/${b.id}/payments`,
      payment({ receivedAt: '2026-12-05T09:30:00+08:00' }),
    );
    expect(manila.status).toBe(201);
    expect(detail(manila).payments[1]?.receivedAt).toBe('2026-12-05T01:30:00.000Z');

    const ahead = await post(
      staff,
      `/${b.id}/payments`,
      payment({ receivedAt: new Date(Date.now() + 3600000).toISOString() }),
    );
    expect(errorOf(ahead).message).toBe('The received time is in the future.');
    const old = await post(
      staff,
      `/${b.id}/payments`,
      payment({ receivedAt: '2020-01-01T00:00:00Z' }),
    );
    expect(errorOf(old).message).toBe('Use a received time within the last year.');
  });

  it('validates the request', async () => {
    const b = await newBooking();
    for (const [body, message] of [
      [payment({ amount: 0 }), 'Enter an amount above zero.'],
      [payment({ amount: 10.5 }), 'Enter a whole number of centavos.'],
      [payment({ amount: 1_000_000_001 }), 'This amount is too large.'],
      [payment({ method: 'CARD' }), ''],
      [payment({ reference: 'a\nb' }), 'Use letters, numbers and punctuation only, on one line.'],
      [payment({ note: 'x‮y' }), 'Remove control and invisible formatting characters.'],
      [payment({ receivedAt: 'yesterday' }), ''],
      [{ amount: 100, method: 'CASH' }, 'Send a new UUID as the idempotency key.'],
    ] as const) {
      const res = await post(staff, `/${b.id}/payments`, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      if (message) expect(errorOf(res).message).toBe(message);
    }
  });

  it('refuses payments on a cancelled booking', async () => {
    const b = await newBooking();
    await post(staff, `/${b.id}/cancel`, { reason: 'Weather' });
    const res = await post(staff, `/${b.id}/payments`, payment());
    expect(res.status).toBe(409);
    expect(errorOf(res).message).toBe('This booking is cancelled. Record a refund instead.');
  });

  it(`allows at most ${PAYMENTS_PER_BOOKING_MAX} payments and refunds per booking`, async () => {
    const b = await newBooking();
    await db.payment.createMany({
      data: Array.from({ length: PAYMENTS_PER_BOOKING_MAX }, () => ({
        organizationId: orgA,
        bookingId: b.id,
        idempotencyKey: randomUUID(),
        kind: 'PAYMENT' as const,
        status: 'SUCCEEDED' as const,
        method: 'CASH' as const,
        amount: 1,
        currency: 'PHP',
        receivedAt: new Date(),
      })),
    });
    const res = await post(staff, `/${b.id}/payments`, payment());
    expect(res.status).toBe(409);
  });

  it('keeps counted payments within one booking maximum, so the sums always fit', async () => {
    const b = await newBooking();
    await post(staff, `/${b.id}/payments`, payment({ amount: 1_000_000_000 }));
    await post(owner, `/${b.id}/refunds`, payment({ amount: 1_000_000_000 }));
    const res = await post(staff, `/${b.id}/payments`, payment({ amount: 1 }));
    expect(res.status).toBe(400);
    expect(errorOf(res).message).toBe('This payment would take the amount paid over the maximum.');
  });
});

describe('idempotency', () => {
  it('records once however often the same request comes, even at once', async () => {
    const b = await newBooking();
    const body = payment();
    expect((await post(staff, `/${b.id}/payments`, body)).status).toBe(201);
    expect((await post(staff, `/${b.id}/payments`, body)).status).toBe(200);
    const together = payment();
    const results = await Promise.all(
      Array.from({ length: 5 }, () => post(staff, `/${b.id}/payments`, together)),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 200, 200, 200, 201]);
    const final = detail(results[0] as request.Response);
    expect(final.payments).toHaveLength(2);
    expect(final.payment.paidAmount).toBe(200000);
  });

  it('refuses a key already used for another booking or kind', async () => {
    const [b1, b2] = [await newBooking(), await newBooking()];
    const body = payment();
    await post(staff, `/${b1.id}/payments`, body);
    const other = await post(staff, `/${b2.id}/payments`, body);
    expect(other.status).toBe(409);
    expect(errorOf(other).message).toBe(
      'This idempotency key was already used for another payment.',
    );
    expect((await post(owner, `/${b1.id}/refunds`, body)).status).toBe(409);
  });

  it('refuses a key reused for a different amount or method instead of dropping the payment', async () => {
    const b = await newBooking();
    const body = payment();
    await post(staff, `/${b.id}/payments`, body);
    expect((await post(staff, `/${b.id}/payments`, { ...body, amount: 999 })).status).toBe(409);
    expect((await post(staff, `/${b.id}/payments`, { ...body, method: 'CASH' })).status).toBe(409);
  });

  it('refuses a key reused with a different reference, note or received time', async () => {
    const b = await newBooking();
    const receivedAt = new Date(Date.now() - 3600_000).toISOString();
    const body = payment({ reference: 'GC-1', note: 'Deposit', receivedAt });
    expect((await post(staff, `/${b.id}/payments`, body)).status).toBe(201);
    expect((await post(staff, `/${b.id}/payments`, body)).status).toBe(200);
    // The same instant written with an offset is the same payment.
    const manila = new Date(Date.parse(receivedAt) + 8 * 3600_000)
      .toISOString()
      .replace('Z', '+08:00');
    expect((await post(staff, `/${b.id}/payments`, { ...body, receivedAt: manila })).status).toBe(
      200,
    );
    for (const change of [
      { reference: 'GC-2' },
      { reference: '' },
      { note: 'Balance' },
      { receivedAt: new Date(Date.now() - 7200_000).toISOString() },
    ]) {
      const res = await post(staff, `/${b.id}/payments`, { ...body, ...change });
      expect(res.status, JSON.stringify(change)).toBe(409);
    }
    // Leaving the received time out of a retry means "as recorded".
    const withoutTime = { ...body, receivedAt: undefined };
    expect((await post(staff, `/${b.id}/payments`, withoutTime)).status).toBe(200);
    expect(detail(await post(staff, `/${b.id}/payments`, body)).payments).toHaveLength(1);
  });
});

describe('refunds', () => {
  it('lets owners and admins refund up to what was paid; staff get 403', async () => {
    const b = await newBooking();
    await post(staff, `/${b.id}/payments`, payment({ amount: 150000 }));
    const byStaff = await post(staff, `/${b.id}/refunds`, payment({ amount: 1000 }));
    expect(byStaff.status).toBe(403);

    const tooMuch = await post(owner, `/${b.id}/refunds`, payment({ amount: 150001 }));
    expect(tooMuch.status).toBe(409);
    expect(errorOf(tooMuch).message).toBe('A refund can be at most what was paid: 1,500.00 PHP.');

    const refunded = detail(
      await post(admin, `/${b.id}/refunds`, payment({ amount: 50000, method: 'CASH' })),
    );
    expect(refunded.payment).toMatchObject({
      paidAmount: 150000,
      refundedAmount: 50000,
      balanceAmount: 220000,
      status: 'PARTIAL',
    });
    expect(refunded.payments[1]).toMatchObject({
      kind: 'REFUND',
      amount: 50000,
      recordedBy: { id: admin.id, name: 'admin Person' },
    });
  });

  it('settles a cancelled booking once what was paid is given back', async () => {
    const b = await newBooking();
    await post(staff, `/${b.id}/payments`, payment({ amount: 100000 }));
    const cancelled = detail(await post(staff, `/${b.id}/cancel`, { reason: 'Weather' }));
    expect(cancelled.payment).toMatchObject({
      amountDue: 0,
      balanceAmount: -100000,
      status: 'OVERPAID',
    });
    const settled = detail(await post(owner, `/${b.id}/refunds`, payment({ amount: 100000 })));
    expect(settled.payment).toMatchObject({ balanceAmount: 0, status: 'PAID' });
    const nothing = await post(owner, `/${b.id}/refunds`, payment({ amount: 1 }));
    expect(errorOf(nothing).message).toBe('Nothing has been paid on this booking to refund.');
  });

  it('pays out at most what was paid when several refunds arrive at once', async () => {
    const b = await newBooking();
    await post(staff, `/${b.id}/payments`, payment({ amount: 100000 }));
    const results = await Promise.all(
      Array.from({ length: 5 }, () => post(owner, `/${b.id}/refunds`, payment({ amount: 60000 }))),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(4);
    const final = await db.payment.aggregate({
      where: { bookingId: b.id, kind: 'REFUND' },
      _sum: { amount: true },
    });
    expect(final._sum.amount).toBe(60000);
  });
});

describe('voiding', () => {
  it('voids a mistake, which then no longer counts; twice changes nothing', async () => {
    const b = await newBooking();
    const paid = detail(await post(staff, `/${b.id}/payments`, payment({ amount: 100000 })));
    const paymentId = paid.payments[0]?.id ?? '';
    const path = `/${b.id}/payments/${paymentId}/void`;

    expect((await post(staff, path, { reason: 'Typo' })).status).toBe(403);
    expect((await post(owner, path, { reason: ' ' })).status).toBe(400);

    const voided = detail(await post(admin, path, { reason: 'Entered twice' }));
    expect(voided.payment).toMatchObject({ paidAmount: 0, status: 'UNPAID' });
    expect(voided.payments[0]?.voided).toMatchObject({
      by: { id: admin.id, name: 'admin Person' },
      reason: 'Entered twice',
    });

    const again = await post(owner, path, { reason: 'Again' });
    expect(again.status).toBe(200);
    expect(detail(again).payments[0]?.voided?.reason).toBe('Entered twice');
  });

  it('does not void a payment whose refund would then exceed what was paid', async () => {
    const b = await newBooking();
    const paid = detail(await post(staff, `/${b.id}/payments`, payment({ amount: 100000 })));
    const refunded = detail(await post(owner, `/${b.id}/refunds`, payment({ amount: 40000 })));
    const [p, r] = [paid.payments[0]?.id, refunded.payments[1]?.id];
    const blocked = await post(owner, `/${b.id}/payments/${p}/void`, { reason: 'Mistake' });
    expect(blocked.status).toBe(409);
    expect(errorOf(blocked).message).toBe(
      'Refunds would then exceed what was paid. Void the refund first.',
    );
    expect((await post(owner, `/${b.id}/payments/${r}/void`, { reason: 'Mistake' })).status).toBe(
      200,
    );
    const done = detail(await post(owner, `/${b.id}/payments/${p}/void`, { reason: 'Mistake' }));
    expect(done.payment).toMatchObject({ paidAmount: 0, refundedAmount: 0, status: 'UNPAID' });
  });

  it('keeps refunds within what was paid when a void and a refund race', async () => {
    for (let round = 0; round < 3; round++) {
      const b = await newBooking();
      const paid = detail(await post(staff, `/${b.id}/payments`, payment({ amount: 100000 })));
      await Promise.all([
        post(owner, `/${b.id}/payments/${paid.payments[0]?.id}/void`, { reason: 'Mistake' }),
        post(admin, `/${b.id}/refunds`, payment({ amount: 100000 })),
      ]);
      const after = await db.payment.groupBy({
        by: ['kind'],
        where: { bookingId: b.id, voidedAt: null },
        _sum: { amount: true },
      });
      const sum = (kind: string) => after.find((g) => g.kind === kind)?._sum.amount ?? 0;
      expect(sum('REFUND')).toBeLessThanOrEqual(sum('PAYMENT'));
    }
  });
});

describe('access', () => {
  it("does not touch another organization's bookings or another booking's payments", async () => {
    const bB = await newBooking(orgB, ownerB);
    expect((await post(owner, `/${bB.id}/payments`, payment())).status).toBe(404);
    expect((await post(owner, `/${bB.id}/refunds`, payment())).status).toBe(404);
    expect(await db.payment.count({ where: { bookingId: bB.id } })).toBe(0);

    const [b1, b2] = [await newBooking(), await newBooking()];
    const paid = detail(await post(staff, `/${b1.id}/payments`, payment()));
    const paymentId = paid.payments[0]?.id;
    expect(
      (await post(owner, `/${b2.id}/payments/${paymentId}/void`, { reason: 'x' })).status,
    ).toBe(404);
    expect((await post(owner, `/${b1.id}/payments/not-a-uuid/void`, { reason: 'x' })).status).toBe(
      404,
    );
    const paidB = detail(await post(ownerB, `/${bB.id}/payments`, payment(), orgB));
    expect(
      (await post(owner, `/${bB.id}/payments/${paidB.payments[0]?.id}/void`, { reason: 'x' }))
        .status,
    ).toBe(404);
    expect(
      (await post(owner, `/${b1.id}/payments/${paidB.payments[0]?.id}/void`, { reason: 'x' }))
        .status,
    ).toBe(404);
  });

  it('refuses at the database what recorded payments must not be', async () => {
    const b = await newBooking();
    const row = {
      organizationId: orgA,
      bookingId: b.id,
      kind: 'PAYMENT' as const,
      status: 'SUCCEEDED' as const,
      method: 'CASH' as const,
      amount: 100,
      currency: 'PHP',
      receivedAt: new Date(),
    };
    const create = (extra: object) =>
      db.payment.create({ data: { ...row, idempotencyKey: randomUUID(), ...extra } });
    await expect(create({ status: 'PENDING' })).rejects.toThrow();
    await expect(create({ amount: 0 })).rejects.toThrow();
    await expect(create({ voidedAt: new Date() })).rejects.toThrow();
    await expect(create({ providerReference: 'x' })).rejects.toThrow();
    const bB = await newBooking(orgB, ownerB);
    await expect(create({ bookingId: bB.id })).rejects.toThrow();
    // The same row with nothing wrong saves, so each refusal above is its check's.
    await create({});
  });
});
