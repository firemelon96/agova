import { randomUUID } from 'node:crypto';
import { createCredentialUser } from '@agova/auth';
import type { BookingStatus } from '@agova/validation';
import { errorResponseSchema, meResponseSchema, platformOverviewSchema } from '@agova/validation';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fromLocal } from '../../src/departures/local-time';
import { createOrganization } from '../../src/organizations/service';
import { RECENT_SIGN_IN_SECONDS } from '../../src/organizations/recent-sign-in';
import { platformOverview } from '../../src/platform/overview';
import { buildTestApp, nextClientIp, WEB_ORIGIN } from '../helpers';
import { integrationDb } from './db';

// The Kumpas dashboard (ADR-0019) against real PostgreSQL.
//   Org A (Website plan, live PayMongo, published site): ownerA; bookings and payments.
//   Org B (Booking page and widget, no PayMongo): ownerB; one booking and one payment.
// Other test files share the database, so figures are checked on a fixed clock far from theirs
// (March 2047) and per business, never as whole-database counts.
const db = integrationDb();
const tag = randomUUID();
const short = tag.slice(0, 8);
const password = `Pw-${randomUUID()}`;
const emailOf = (prefix: string) => `${prefix}-${tag}@example.test`;
const OPERATOR = emailOf('operator');
const UNVERIFIED_OPERATOR = emailOf('unverified');
const { app, auth } = buildTestApp({
  db,
  // As parseEnv gives it: lower case.
  operatorEmails: [OPERATOR, UNVERIFIED_OPERATOR],
});
const userEmails: string[] = [];
const orgIds: string[] = [];
const TZ = 'Asia/Manila';

// Guest details that must never appear in the dashboard's answer.
const GUEST_NAME = `Zelda Guestname ${short}`;
const GUEST_EMAIL = `zelda-${short}@guest.example`;
const GUEST_PHONE = '09179990001';
const GUEST_NOTE = `secret-note-${short}`;

const NOW = new Date('2047-03-15T04:00:00Z');
const day = (n: number) => new Date(NOW.getTime() - n * 86_400_000);

interface Person {
  id: string;
  cookie: string;
}

async function person(prefix: string): Promise<Person> {
  const email = emailOf(prefix);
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

async function service(org: string, status: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED') {
  const row = await db.service.create({
    data: {
      organizationId: org,
      name: `Tour ${status}`,
      status,
      durationMinutes: 480,
      defaultCapacity: 20,
      adultPrice: 100000,
    },
  });
  return row.id;
}

async function departure(org: string, serviceId: string) {
  const row = await db.departure.create({
    data: {
      organizationId: org,
      serviceId,
      startsAt: fromLocal('2047-04-01', '08:00', TZ),
      capacity: 40,
      periodName: 'Morning',
    },
  });
  return row.id;
}

async function booking(
  org: string,
  departureId: string,
  createdAt: Date,
  {
    status = 'CONFIRMED',
    source = 'WALK_IN',
    adults = 1,
    children = 0,
  }: {
    status?: BookingStatus;
    source?: 'WALK_IN' | 'ONLINE';
    adults?: number;
    children?: number;
  } = {},
) {
  const row = await db.booking.create({
    data: {
      organizationId: org,
      departureId,
      idempotencyKey: randomUUID(),
      reference: reference(),
      status,
      // The database asks this of every pending booking.
      holdExpiresAt: status === 'PENDING' ? new Date(createdAt.getTime() + 900_000) : null,
      adults,
      children,
      seatsHeld: adults + children,
      source,
      guestName: GUEST_NAME,
      guestPhone: GUEST_PHONE,
      guestEmail: GUEST_EMAIL,
      notes: GUEST_NOTE,
      currency: 'PHP',
      priceLines: [],
      serviceName: 'Tour as sold',
      listPriceAmount: 100000,
      priceAmount: 100000,
      includedFeesAmount: 0,
      payOnDayAmount: 0,
      totalAmount: 100000,
      createdAt,
    },
  });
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

let operator: Person, unverified: Person, ownerA: Person, ownerB: Person, adminA: Person;
let orgA: string, orgB: string;

beforeAll(async () => {
  [operator, unverified, ownerA, ownerB, adminA] = (await Promise.all(
    ['operator', 'unverified', 'ownera', 'ownerb', 'admina'].map(person),
  )) as [Person, Person, Person, Person, Person];
  // Signed in, then the email is no longer verified: the list alone must not be enough.
  await db.user.update({ where: { id: unverified.id }, data: { emailVerified: false } });

  orgA = (await createOrganization(db, { name: `A ${tag}`, timezone: TZ, ownerUserId: ownerA.id }))
    .id;
  orgB = (await createOrganization(db, { name: `B ${tag}`, timezone: TZ, ownerUserId: ownerB.id }))
    .id;
  orgIds.push(orgA, orgB);
  await db.membership.create({ data: { organizationId: orgA, userId: adminA.id, role: 'ADMIN' } });
  // A is new in the period; B was created long before it.
  await db.organization.update({
    where: { id: orgA },
    data: { plan: 'WEBSITE', serviceLimit: 7, createdAt: day(3) },
  });
  await db.organization.update({ where: { id: orgB }, data: { createdAt: day(400) } });
  await db.organizationSite.create({
    data: { organizationId: orgA, draft: {}, published: {}, publishedAt: day(2), live: true },
  });
  await db.organizationGateway.create({
    data: {
      organizationId: orgA,
      provider: 'PAYMONGO',
      mode: 'LIVE',
      publicKey: `pk_live_${short}`,
      secretKeyCiphertext: 'v1.iv.tag.data',
      secretKeyLast4: 'wxyz',
      webhookId: `hook_platform_${short}`,
      webhookSecretCiphertext: 'v1.iv.tag.data',
    },
  });

  const published = await service(orgA, 'PUBLISHED');
  await service(orgA, 'DRAFT');
  await service(orgA, 'ARCHIVED');
  const serviceB = await service(orgB, 'PUBLISHED');
  const depA = await departure(orgA, published);
  const depB = await departure(orgB, serviceB);

  // In the last 7 days: 3 bookings in A (1 online), 1 in B.
  const online = await booking(orgA, depA, day(1), { source: 'ONLINE', adults: 2, children: 1 });
  await booking(orgA, depA, day(2), { adults: 3 });
  await booking(orgA, depA, day(5), { status: 'CANCELLED', adults: 5 });
  const inB = await booking(orgB, depB, day(6));
  // Before the last 7 days, within 30.
  const older = await booking(orgA, depA, day(20), { adults: 4 });

  await payment(orgA, online, 'PAYMENT', 50000, day(1));
  await payment(orgA, online, 'REFUND', 10000, day(1));
  await payment(orgA, online, 'PAYMENT', 99999, day(1), {
    voidedAt: day(1),
    voidReason: 'Entered twice',
  });
  await payment(orgA, older, 'PAYMENT', 30000, day(20));
  await payment(orgB, inB, 'PAYMENT', 20000, day(6));
});

afterAll(async () => {
  // Payments keep their bookings and bookings their departures (ON DELETE RESTRICT).
  await db.payment.deleteMany({ where: { organizationId: { in: orgIds } } });
  await db.booking.deleteMany({ where: { organizationId: { in: orgIds } } });
  await db.organization.deleteMany({ where: { id: { in: orgIds } } });
  await db.user.deleteMany({ where: { email: { in: userEmails } } });
  await db.$disconnect();
});

const overview = (period: '7d' | '30d' | '90d') => platformOverview(db, period, { now: NOW });

describe('platform overview figures (ADR-0019)', () => {
  it('describes each business', async () => {
    const result = platformOverviewSchema.parse(await overview('7d'));
    const a = result.businesses.find((b) => b.id === orgA);
    const b = result.businesses.find((b) => b.id === orgB);
    expect(a).toEqual({
      id: orgA,
      name: `A ${tag}`,
      slug: null,
      plan: 'WEBSITE',
      ownerEmail: emailOf('ownera'),
      members: 2,
      services: 2,
      serviceLimit: 7,
      bookingsMade: 3,
      lastBookingAt: day(1).toISOString(),
      gateway: 'LIVE',
      websitePublished: true,
      setup: { ownerJoined: true, servicePublished: true, onlineBooking: true },
      createdAt: day(3).toISOString(),
    });
    expect(b).toMatchObject({
      plan: 'BOOKING_PAGE',
      ownerEmail: emailOf('ownerb'),
      members: 1,
      services: 1,
      serviceLimit: 5,
      bookingsMade: 1,
      lastBookingAt: day(6).toISOString(),
      gateway: 'NONE',
      websitePublished: false,
      // Published, with a staff booking only.
      setup: { ownerJoined: true, servicePublished: true, onlineBooking: false },
    });
  });

  it('adds up the period across businesses', async () => {
    const { totals, period } = await overview('7d');
    expect(period).toEqual({
      preset: '7d',
      since: day(7).toISOString(),
      until: NOW.toISOString(),
    });
    expect(totals).toMatchObject({
      newBusinesses: 1,
      bookingsMade: 4,
      bookingsOnline: 1,
      bookingsByStaff: 3,
      // Cancelled left out: 2 adults and 1 child, 3 adults, 1 adult.
      guestsBooked: 7,
      // 500.00 less a 100.00 refund in A, 200.00 in B; the voided payment left out.
      depositsReceived: [{ currency: 'PHP', amount: 60000 }],
    });
  });

  it('widens with the period', async () => {
    const { totals, businesses } = await overview('30d');
    expect(totals).toMatchObject({ bookingsMade: 5, guestsBooked: 11 });
    expect(totals.depositsReceived).toEqual([{ currency: 'PHP', amount: 90000 }]);
    expect(businesses.find((b) => b.id === orgA)?.bookingsMade).toBe(4);
  });

  it('keeps totals consistent with the rows', async () => {
    const { totals, businesses } = await overview('90d');
    expect(totals.businesses).toBe(businesses.length);
    expect(totals.byPlan.BOOKING_PAGE + totals.byPlan.WEBSITE).toBe(businesses.length);
    expect(totals.members).toBe(businesses.reduce((n, b) => n + b.members, 0));
    expect(totals.bookingsMade).toBe(businesses.reduce((n, b) => n + b.bookingsMade, 0));
  });

  it('works out each setup step by its own rule', async () => {
    const owner = await person('ownerc');
    const org = (
      await createOrganization(db, { name: `C ${tag}`, timezone: TZ, ownerUserId: owner.id })
    ).id;
    orgIds.push(org);
    const setup = async () => (await overview('7d')).businesses.find((b) => b.id === org)?.setup;
    const verified = (emailVerified: boolean) =>
      db.user.update({ where: { id: owner.id }, data: { emailVerified } });

    // Invited, not joined; drafts and archived services are not published.
    await verified(false);
    await service(org, 'DRAFT');
    const tour = await service(org, 'ARCHIVED');
    const none = { ownerJoined: false, servicePublished: false, onlineBooking: false };
    expect(await setup()).toEqual(none);

    await verified(true);
    expect(await setup()).toEqual({ ...none, ownerJoined: true });

    await db.service.update({ where: { id: tour }, data: { status: 'PUBLISHED' } });
    const published = { ownerJoined: true, servicePublished: true, onlineBooking: false };
    expect(await setup()).toEqual(published);

    // A staff booking, and online ones that did not go through, are not a first online booking.
    const dep = await departure(org, tour);
    await booking(org, dep, day(1));
    const online = await booking(org, dep, day(1), { source: 'ONLINE', status: 'PENDING' });
    for (const status of ['PENDING', 'EXPIRED', 'CANCELLED'] as const) {
      await db.booking.update({ where: { id: online }, data: { status } });
      expect(await setup(), status).toEqual(published);
    }
    for (const status of ['CONFIRMED', 'COMPLETED', 'NO_SHOW'] as const) {
      await db.booking.update({ where: { id: online }, data: { status } });
      expect(await setup(), status).toEqual({ ...published, onlineBooking: true });
    }

    // As things stand now: archiving the only published tour undoes that step.
    await db.service.update({ where: { id: tour }, data: { status: 'ARCHIVED' } });
    expect(await setup()).toEqual({ ...published, servicePublished: false, onlineBooking: true });
  });

  it('never carries a guest detail', async () => {
    const text = JSON.stringify(await overview('90d'));
    for (const secret of [GUEST_NAME, GUEST_EMAIL, GUEST_PHONE, GUEST_NOTE]) {
      expect(text).not.toContain(secret);
    }
  });
});

describe('GET /api/v1/platform/overview (ADR-0019)', () => {
  const get = (cookie?: string, query = '') => {
    const req = request(app).get(`/api/v1/platform/overview${query}`);
    return cookie ? req.set('cookie', cookie) : req;
  };

  it('answers an operator with every business', async () => {
    const res = await get(operator.cookie);
    expect(res.status).toBe(200);
    const body = platformOverviewSchema.parse(res.body);
    expect(body.period.preset).toBe('30d');
    expect(body.businesses.map((b) => b.id)).toEqual(expect.arrayContaining([orgA, orgB]));
    expect(res.headers['cache-control']).toBe('private, no-store');
  });

  it('takes the period from the query, and refuses an unknown one', async () => {
    expect(
      platformOverviewSchema.parse((await get(operator.cookie, '?period=7d')).body).period.preset,
    ).toBe('7d');
    const res = await get(operator.cookie, '?period=1y');
    expect(res.status).toBe(400);
    expect(errorResponseSchema.parse(res.body).error.code).toBe('BAD_REQUEST');
  });

  it('asks for a sign-in when signed out', async () => {
    const res = await get();
    expect(res.status).toBe(401);
    expect(errorResponseSchema.parse(res.body).error.code).toBe('UNAUTHENTICATED');
  });

  it('answers 404 to business owners and admins, and to an unverified listed email', async () => {
    for (const who of [ownerA, adminA, ownerB, unverified]) {
      const res = await get(who.cookie);
      expect(res.status).toBe(404);
      expect(errorResponseSchema.parse(res.body).error).toMatchObject({
        code: 'NOT_FOUND',
        message: 'Route not found',
      });
    }
  });

  it('answers 404 to everyone when no operator is set', async () => {
    const { app: closed } = buildTestApp({ db });
    const res = await request(closed)
      .get('/api/v1/platform/overview')
      .set('cookie', operator.cookie);
    expect(res.status).toBe(404);
  });

  it(`asks an operator who signed in over ${RECENT_SIGN_IN_SECONDS / 60} minutes ago to sign in again`, async () => {
    const signIn = await person('operator-old');
    const { app: withOld } = buildTestApp({ db, operatorEmails: [emailOf('operator-old')] });
    const old = new Date(Date.now() - (RECENT_SIGN_IN_SECONDS + 60) * 1000);
    await db.session.updateMany({ where: { userId: signIn.id }, data: { createdAt: old } });
    const res = await request(withOld)
      .get('/api/v1/platform/overview')
      .set('cookie', signIn.cookie);
    expect(res.status).toBe(403);
    expect(errorResponseSchema.parse(res.body).error.code).toBe('REAUTH_REQUIRED');
  });
});

describe('GET /api/v1/me isOperator (ADR-0019)', () => {
  const isOperatorFor = async (cookie: string, on = app) => {
    const res = await request(on).get('/api/v1/me').set('cookie', cookie);
    expect(res.status).toBe(200);
    return meResponseSchema.parse(res.body).isOperator;
  };

  it('is true for a verified operator only', async () => {
    expect(await isOperatorFor(operator.cookie)).toBe(true);
    expect(await isOperatorFor(ownerA.cookie)).toBe(false);
    expect(await isOperatorFor(unverified.cookie)).toBe(false);
  });

  it('is false for everyone when no operator is set', async () => {
    expect(await isOperatorFor(operator.cookie, buildTestApp({ db }).app)).toBe(false);
  });
});
