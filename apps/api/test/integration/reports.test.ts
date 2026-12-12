import { randomUUID } from 'node:crypto';
import { createCredentialUser } from '@agova/auth';
import { errorResponseSchema, overviewReportSchema } from '@agova/validation';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fromLocal } from '../../src/departures/local-time';
import { createOrganization } from '../../src/organizations/service';
import { overviewReport } from '../../src/reports/overview';
import { buildTestApp, nextClientIp, WEB_ORIGIN } from '../helpers';
import { integrationDb } from './db';

// Basic dashboard reporting (ADR-0016) against real PostgreSQL.
//   Org A (Asia/Manila, PHP): owner, admin, staff; fixtures on a fixed clock.
//   Org B (Asia/Manila): ownerB, with a booking and a payment that must never show in A.
const db = integrationDb();
const { app, auth } = buildTestApp({ db });
const tag = randomUUID();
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

const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const reference = () =>
  Array.from({ length: 8 }, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join('');

// Saturday 15 June 2030, 12:00 in Manila. "Last 7 days" starts 9 June, 00:00 Manila
// (8 June 16:00 UTC); upcoming runs to the end of 21 June.
const NOW = new Date('2030-06-15T04:00:00Z');
const PERIOD_START = new Date('2030-06-08T16:00:00Z');
const minutes = (n: number) => n * 60_000;
const at = (offset: number) => new Date(NOW.getTime() + offset);

let owner: Person, admin: Person, staff: Person, ownerB: Person, outsider: Person;
let orgA: string, orgB: string;
let alpha: string, beta: string;
let d1: string;
const bookingsA: string[] = [];

async function service(org: string, name: string): Promise<string> {
  const row = await db.service.create({
    data: {
      organizationId: org,
      name,
      durationMinutes: 480,
      defaultCapacity: 20,
      adultPrice: 100000,
    },
  });
  return row.id;
}

async function departure(org: string, serviceId: string, date: string, seatsTaken = 0) {
  const row = await db.departure.create({
    data: {
      organizationId: org,
      serviceId,
      startsAt: fromLocal(date, '08:00', TZ),
      capacity: 20,
      seatsTaken,
      periodName: 'Morning',
    },
  });
  return row.id;
}

async function booking(
  org: string,
  departureId: string,
  status: 'PENDING' | 'CONFIRMED' | 'CANCELLED' | 'COMPLETED',
  createdAt: Date,
  extra: {
    adults?: number;
    children?: number;
    holdExpiresAt?: Date;
    isRequest?: boolean;
    approvedAt?: Date;
  } = {},
): Promise<string> {
  const adults = extra.adults ?? 1;
  const children = extra.children ?? 0;
  const row = await db.booking.create({
    data: {
      organizationId: org,
      departureId,
      idempotencyKey: randomUUID(),
      reference: reference(),
      status,
      adults,
      children,
      seatsHeld: adults + children,
      source: 'WALK_IN',
      guestName: 'Guest',
      guestPhone: '09171234567',
      guestEmail: 'guest@example.test',
      currency: 'PHP',
      priceLines: [],
      serviceName: 'Tour as sold',
      listPriceAmount: 100000,
      priceAmount: 100000,
      includedFeesAmount: 0,
      payOnDayAmount: 0,
      totalAmount: 100000,
      createdAt,
      holdExpiresAt: extra.holdExpiresAt ?? null,
      isRequest: extra.isRequest ?? false,
      approvedAt: extra.approvedAt ?? null,
    },
  });
  if (org === orgA) bookingsA.push(row.id);
  return row.id;
}

async function payment(
  org: string,
  bookingId: string,
  kind: 'PAYMENT' | 'REFUND',
  amount: number,
  receivedAt: Date,
  extra: object = {},
) {
  await db.payment.create({
    data: {
      organizationId: org,
      bookingId,
      idempotencyKey: randomUUID(),
      kind,
      status: 'SUCCEEDED',
      method: 'CASH',
      amount,
      currency: 'PHP',
      receivedAt,
      ...extra,
    },
  });
}

beforeAll(async () => {
  [owner, admin, staff, ownerB, outsider] = (await Promise.all(
    ['owner', 'admin', 'staff', 'ownerb', 'outsider'].map(person),
  )) as [Person, Person, Person, Person, Person];
  orgA = (await createOrganization(db, { name: `A ${tag}`, timezone: TZ, ownerUserId: owner.id }))
    .id;
  orgB = (await createOrganization(db, { name: `B ${tag}`, timezone: TZ, ownerUserId: ownerB.id }))
    .id;
  orgIds.push(orgA, orgB);
  await db.membership.createMany({
    data: [
      { organizationId: orgA, userId: admin.id, role: 'ADMIN' },
      { organizationId: orgA, userId: staff.id, role: 'STAFF' },
    ],
  });

  alpha = await service(orgA, `Alpha ${tag}`);
  beta = await service(orgA, `Beta ${tag}`);
  const d0 = await departure(orgA, alpha, '2030-06-10');
  d1 = await departure(orgA, alpha, '2030-06-16', 4);
  const d2 = await departure(orgA, beta, '2030-06-25');

  const b1 = await booking(orgA, d1, 'CONFIRMED', at(-minutes(24 * 60)), {
    adults: 2,
    children: 1,
  });
  // A deposit hold, a waiting request, and a request whose reply time has ended.
  await booking(orgA, d1, 'PENDING', at(-minutes(5)), { holdExpiresAt: at(minutes(10)) });
  await booking(orgA, d2, 'PENDING', at(-minutes(30)), {
    isRequest: true,
    holdExpiresAt: at(minutes(60)),
  });
  await booking(orgA, d2, 'PENDING', at(-minutes(90)), {
    isRequest: true,
    holdExpiresAt: at(-minutes(1)),
  });
  const b5 = await booking(orgA, d1, 'CANCELLED', at(-minutes(120)));
  // One minute before the period, and exactly at its start.
  await booking(orgA, d2, 'CONFIRMED', new Date(PERIOD_START.getTime() - minutes(1)));
  const b7 = await booking(orgA, d0, 'COMPLETED', PERIOD_START);
  // An approved request waiting for its deposit.
  await booking(orgA, d2, 'PENDING', at(-minutes(10)), {
    isRequest: true,
    approvedAt: at(-minutes(5)),
    holdExpiresAt: at(minutes(60)),
  });

  await payment(orgA, b1, 'PAYMENT', 1000, at(-minutes(24 * 60)));
  await payment(orgA, b1, 'PAYMENT', 500, at(-minutes(60)), {
    voidedAt: at(-minutes(30)),
    voidReason: 'Entered twice',
  });
  await payment(orgA, b1, 'REFUND', 200, at(-minutes(20)));
  await payment(orgA, b1, 'PAYMENT', 300, new Date(PERIOD_START.getTime() - minutes(1)));
  await payment(orgA, b7, 'PAYMENT', 700, PERIOD_START);
  // Money kept on a cancelled booking is still money received.
  await payment(orgA, b5, 'PAYMENT', 250, at(-minutes(100)));

  const sB = await service(orgB, `Gamma ${tag}`);
  const dB = await departure(orgB, sB, '2030-06-16', 1);
  const bB = await booking(orgB, dB, 'CONFIRMED', at(-minutes(15)));
  await payment(orgB, bB, 'PAYMENT', 9999, at(-minutes(15)));
});

afterAll(async () => {
  // Payments keep their bookings and bookings their departures (ON DELETE RESTRICT).
  await db.payment.deleteMany({ where: { organizationId: { in: orgIds } } });
  await db.booking.deleteMany({ where: { organizationId: { in: orgIds } } });
  await db.organization.deleteMany({ where: { id: { in: orgIds } } });
  await db.user.deleteMany({ where: { email: { in: userEmails } } });
  await db.$disconnect();
});

const report = (period: '7d' | '30d' | '90d', withRevenue = true, now = NOW) =>
  overviewReport(db, { id: orgA, timezone: TZ, currency: 'PHP' }, period, { withRevenue, now });

describe('overview report definitions (ADR-0016)', () => {
  it('counts bookings made in the period by their status now, from local midnight', async () => {
    const r = overviewReportSchema.parse(await report('7d'));
    expect(r.period).toEqual({ preset: '7d', from: '2030-06-09', to: '2030-06-15', timezone: TZ });
    expect(r.currency).toBe('PHP');
    expect(r.bookingsMade).toBe(7);
    expect(r.byStatus).toEqual({
      PENDING: 4,
      CONFIRMED: 1,
      CANCELLED: 1,
      COMPLETED: 1,
      NO_SHOW: 0,
      EXPIRED: 0,
    });
  });

  it('splits pending work into requests to answer and deposits due', async () => {
    const r = await report('7d');
    expect(r.pending).toEqual({ requestsToAnswer: 1, depositsDue: 2 });
  });

  it('counts confirmed bookings and guests on departures in the next 7 days', async () => {
    const r = await report('7d');
    expect(r.upcoming).toEqual({ until: '2030-06-21', bookings: 1, guests: 3 });
    expect(r.nextDepartures).toEqual([
      expect.objectContaining({
        departureId: d1,
        serviceId: alpha,
        serviceName: `Alpha ${tag}`,
        localDate: '2030-06-16',
        localTime: '08:00',
        periodName: 'Morning',
        isPrivate: false,
        guests: 4,
        capacity: 20,
        seatsLeft: 16,
      }),
    ]);
  });

  it('ranks services by bookings made, cancelled and expired left out', async () => {
    const r = await report('7d');
    // Alpha: confirmed, pending and completed (the cancelled one left out). Beta: three pending,
    // one of them past its reply time but not yet expired by the sweep. A tie goes by name.
    expect(r.popularServices).toEqual([
      { serviceId: alpha, name: `Alpha ${tag}`, bookings: 3, revenueAmount: 1750 },
      { serviceId: beta, name: `Beta ${tag}`, bookings: 3, revenueAmount: 0 },
    ]);
  });

  it('counts revenue received less refunds, voided entries and earlier money left out', async () => {
    const r = await report('7d');
    expect(r.revenue).toEqual({ receivedAmount: 1950, refundedAmount: 200, netAmount: 1750 });
    // 30 days take in the booking and payment from just before the 7-day period.
    const month = await report('30d');
    expect(month.bookingsMade).toBe(8);
    expect(month.revenue).toEqual({ receivedAmount: 2250, refundedAmount: 200, netAmount: 2050 });
  });

  it('leaves revenue out entirely without revenue:view', async () => {
    const r = await report('7d', false);
    expect(r).not.toHaveProperty('revenue');
    for (const s of r.popularServices) expect(s).not.toHaveProperty('revenueAmount');
  });

  it('lists only this organization’s newest bookings', async () => {
    const r = await report('90d');
    expect(r.recentBookings).toHaveLength(5);
    for (const b of r.recentBookings) expect(bookingsA).toContain(b.id);
    const times = r.recentBookings.map((b) => b.createdAt);
    expect([...times].sort().reverse()).toEqual(times);
  });
});

describe('GET /reports/overview', () => {
  const get = (who: Person, org = orgA, query: Record<string, string> = {}) =>
    request(app)
      .get(`/api/v1/organizations/${org}/reports/overview`)
      .query(query)
      .set('cookie', who.cookie);

  it('gives owners and admins revenue, and staff the rest without it', async () => {
    for (const who of [owner, admin]) {
      const res = await get(who);
      expect(res.status).toBe(200);
      const body = overviewReportSchema.parse(res.body);
      expect(body.period.preset).toBe('30d');
      expect(body.revenue).toBeDefined();
    }
    const res = await get(staff, orgA, { period: '7d' });
    expect(res.status).toBe(200);
    expect(res.body).not.toHaveProperty('revenue');
    expect(overviewReportSchema.parse(res.body).period.preset).toBe('7d');
  });

  it('answers 404 to non-members and to another organization’s owner', async () => {
    for (const who of [outsider, ownerB]) {
      const res = await get(who);
      expect(res.status).toBe(404);
      errorResponseSchema.parse(res.body);
    }
  });

  it('answers 401 without a session', async () => {
    const res = await request(app).get(`/api/v1/organizations/${orgA}/reports/overview`);
    expect(res.status).toBe(401);
  });

  it('refuses a period that is not a preset', async () => {
    for (const period of ['14d', 'custom', '']) {
      const res = await get(owner, orgA, { period });
      expect(res.status).toBe(400);
      expect(errorResponseSchema.parse(res.body).error.code).toBe('BAD_REQUEST');
    }
  });

  it('keeps another organization’s money out of its own report', async () => {
    const res = await get(ownerB, orgB, { period: '7d' });
    expect(res.status).toBe(200);
    const body = overviewReportSchema.parse(res.body);
    // Org B's fixtures are dated 2030, after the real clock: nothing falls in the period yet.
    expect(body.revenue).toEqual({ receivedAmount: 0, refundedAmount: 0, netAmount: 0 });
    for (const b of body.recentBookings) expect(bookingsA).not.toContain(b.id);
  });
});
