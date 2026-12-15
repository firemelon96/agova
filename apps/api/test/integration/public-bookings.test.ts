import { randomUUID } from 'node:crypto';
import { createCredentialUser } from '@agova/auth';
import {
  bookingLookupResponseSchema,
  bookingResponseSchema,
  defaultWebsiteContent,
  errorResponseSchema,
  guestBookingResponseSchema,
} from '@agova/validation';
import request from 'supertest';
import { EmailSendError } from '@agova/notifications';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DEPOSIT_UNAVAILABLE_MESSAGE, GUEST_PRIVATE_MESSAGE } from '../../src/bookings/bookings';
import { createOrganization } from '../../src/organizations/service';
import {
  GUEST_BOOKINGS_PER_10_MINUTES,
  LOOKUP_NOT_FOUND,
  LOOKUPS_PER_CLIENT_PER_15_MINUTES,
  LOOKUPS_PER_REFERENCE_PER_15_MINUTES,
} from '../../src/public/routes';
import { buildTestApp, nextClientIp, WEB_ORIGIN } from '../helpers';
import { integrationDb } from './db';

// Guest bookings on the public page (ADR-0004 slice 2) against real PostgreSQL: booking, the
// signed booking link, and finding a booking again. Two organizations with public addresses.
const db = integrationDb();
const { app, auth, logs, emails } = buildTestApp({ db });
const tag = randomUUID();
const short = tag.slice(0, 8);
const password = `Pw-${randomUUID()}`;
const userEmails: string[] = [];
const orgIds: string[] = [];
const DAY = 86400000;
const slugA = `ga-${short}`;
const slugB = `gb-${short}`;

let orgA: string;
let orgB: string;
let staffCookie: string;

async function signedInOwner(): Promise<{ id: string; cookie: string }> {
  const email = `guest-owner-${tag}@example.test`;
  userEmails.push(email);
  const { id } = await createCredentialUser(auth, {
    email,
    password,
    name: 'Owner',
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

async function service(org: string, extra: object = {}): Promise<string> {
  const row = await db.service.create({
    data: {
      organizationId: org,
      name: `Tour ${randomUUID().slice(0, 8)}`,
      status: 'PUBLISHED',
      durationMinutes: 480,
      defaultCapacity: 10,
      adultPrice: 140000,
      childPrice: 100000,
      infantPrice: 0,
      privatePrice: 900000,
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

async function departure(
  serviceId: string,
  { org = orgA, capacity = 10, startsAt = new Date(Date.now() + 7 * DAY) } = {},
): Promise<string> {
  const row = await db.departure.create({
    data: { organizationId: org, serviceId, startsAt, capacity },
  });
  return row.id;
}

function guestBody(departureId: string, extra: object = {}) {
  return {
    idempotencyKey: randomUUID(),
    departureId,
    adults: 2,
    children: 1,
    guest: { name: 'Juan Dela Cruz', phone: '0917 123 4567', email: 'Juan@Example.test' },
    notes: 'Vegetarian lunch please',
    ...extra,
  };
}

function book(slug: string, body: object, ip = nextClientIp()) {
  return request(app)
    .post(`/api/v1/public/organizations/${slug}/bookings`)
    .set('origin', WEB_ORIGIN)
    .set('x-forwarded-for', ip)
    .send(body);
}

function view(slug: string, reference: string, token?: string | string[]) {
  const req = request(app).get(`/api/v1/public/organizations/${slug}/bookings/${reference}`);
  return token === undefined ? req : req.query({ t: token });
}

function lookup(slug: string, body: object, ip = nextClientIp()) {
  return request(app)
    .post(`/api/v1/public/organizations/${slug}/bookings/lookup`)
    .set('origin', WEB_ORIGIN)
    .set('x-forwarded-for', ip)
    .send(body);
}

async function booked(slug: string, body: object) {
  const res = await book(slug, body);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return guestBookingResponseSchema.parse(res.body);
}

async function seats(departureId: string) {
  return db.departure.findUniqueOrThrow({
    where: { id: departureId },
    select: { seatsTaken: true },
  });
}

function errorOf(res: request.Response) {
  return errorResponseSchema.parse(res.body).error;
}

beforeAll(async () => {
  const owner = await signedInOwner();
  staffCookie = owner.cookie;
  orgA = (
    await createOrganization(db, {
      name: `A ${tag}`,
      timezone: 'Asia/Manila',
      slug: slugA,
      ownerUserId: owner.id,
    })
  ).id;
  orgB = (
    await createOrganization(db, {
      name: `B ${tag}`,
      timezone: 'UTC',
      slug: slugB,
      ownerUserId: owner.id,
    })
  ).id;
  orgIds.push(orgA, orgB);
  // Trip descriptions, photos and package details need the Website plan (ADR-0017, amended
  // 2026-12-15); these tests are about everything else, and the plan has its own tests.
  await db.organization.updateMany({
    where: { id: { in: [orgA, orgB] } },
    data: { plan: 'WEBSITE' },
  });
});

afterAll(async () => {
  await db.payment.deleteMany({ where: { organizationId: { in: orgIds } } });
  await db.booking.deleteMany({ where: { organizationId: { in: orgIds } } });
  await db.organization.deleteMany({ where: { id: { in: orgIds } } });
  await db.user.deleteMany({ where: { email: { in: userEmails } } });
  await db.$disconnect();
});

describe('guest booking', () => {
  it('books at the listed price, CONFIRMED and ONLINE with no creator, and takes the seats', async () => {
    const departureId = await departure(await service(orgA, { name: `Island ${short}` }));
    const res = await book(slugA, guestBody(departureId));
    expect(res.status).toBe(201);
    const { booking, token } = guestBookingResponseSchema.strict().parse(res.body);
    expect(booking).toMatchObject({
      status: 'CONFIRMED',
      businessName: `A ${tag}`,
      serviceName: `Island ${short}`,
      adults: 2,
      children: 1,
      infants: 0,
      periodName: null,
      isPrivate: false,
      guest: { name: 'Juan Dela Cruz', phone: '•••• 4567', email: 'j•••@example.test' },
      currency: 'PHP',
      // 2 × 1,400 + 1 × 1,000, plus 3 × 200 environmental fee on the day.
      price: { payOnDayAmount: 60000, totalAmount: 440000 },
      toPayAmount: 440000,
    });
    expect(booking.price.lines.map((l) => [l.kind, l.quantity, l.amount])).toEqual([
      ['ADULT', 2, 280000],
      ['CHILD', 1, 100000],
      ['FEE', 3, 60000],
    ]);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    // Exactly the guest's view: no notes, source, payments, history, ids or staff.
    expect(Object.keys((res.body as { booking: object }).booking).sort()).toEqual(
      Object.keys(booking).sort(),
    );
    expect(JSON.stringify(res.body)).not.toContain('Vegetarian');
    expect(JSON.stringify(res.body)).not.toContain('123 4567');

    const row = await db.booking.findUniqueOrThrow({
      where: { reference: booking.reference },
      select: {
        organizationId: true,
        source: true,
        createdById: true,
        overrideReason: true,
        guestEmail: true,
        notes: true,
        statusChanges: { select: { toStatus: true, changedById: true } },
      },
    });
    expect(row).toEqual({
      organizationId: orgA,
      source: 'ONLINE',
      createdById: null,
      overrideReason: null,
      guestEmail: 'juan@example.test',
      notes: 'Vegetarian lunch please',
      statusChanges: [{ toStatus: 'CONFIRMED', changedById: null }],
    });
    expect(await seats(departureId)).toEqual({ seatsTaken: 3 });

    // Staff see it in their bookings, as Online, with the guest's notes.
    const staffView = await request(app)
      .get(`/api/v1/organizations/${orgA}/bookings`)
      .set('cookie', staffCookie)
      .query({ from: booking.localDate, to: booking.localDate });
    const listed = (staffView.body as { bookings: { reference: string; source: string }[] })
      .bookings;
    expect(listed.find((b) => b.reference === booking.reference)?.source).toBe('ONLINE');
  });

  it('logs ids and counts, never the guest details', async () => {
    const departureId = await departure(await service(orgA));
    await booked(
      slugA,
      guestBody(departureId, { guest: { name: 'Maria Logcheck', phone: '0918 555 0199' } }),
    );
    expect(logs()).toContain('"channel":"ONLINE"');
    expect(logs()).not.toContain('Logcheck');
    expect(logs()).not.toContain('555 0199');
  });

  it('refuses private trips on tours without a deposit (ADR-0014 decision 6), and takes no seats', async () => {
    const departureId = await departure(await service(orgA), { capacity: 8 });
    const res = await book(slugA, guestBody(departureId, { isPrivate: true }));
    expect(res.status).toBe(409);
    expect(errorOf(res).message).toBe(GUEST_PRIVATE_MESSAGE);
    expect(await seats(departureId)).toEqual({ seatsTaken: 0 });
  });

  it('refuses draft and archived services as unknown, and deposit ones with a reason', async () => {
    const cases: [string, number, string][] = [
      [await departure(await service(orgA, { status: 'DRAFT' })), 404, 'Departure not found'],
      [await departure(await service(orgA, { status: 'ARCHIVED' })), 404, 'Departure not found'],
      [
        await departure(await service(orgA, { depositPercent: 100 })),
        409,
        DEPOSIT_UNAVAILABLE_MESSAGE,
      ],
      [randomUUID(), 404, 'Departure not found'],
    ];
    for (const [departureId, status, message] of cases) {
      const res = await book(slugA, guestBody(departureId));
      expect(res.status, message).toBe(status);
      expect(errorOf(res).message).toBe(message);
    }
    for (const [departureId] of cases.slice(0, 3)) {
      expect(await seats(departureId)).toEqual({ seatsTaken: 0 });
    }
  });

  it("refuses another organization's departure through this page", async () => {
    const theirs = await departure(await service(orgB), { org: orgB });
    const res = await book(slugA, guestBody(theirs));
    expect(res.status).toBe(404);
    expect(errorOf(res).message).toBe('Departure not found');
    expect(await seats(theirs)).toEqual({ seatsTaken: 0 });
    expect((await book(`zz-${short}`, guestBody(theirs))).status).toBe(404);
  });

  it('refuses full, started and private-held departures', async () => {
    const tour = await service(orgA);
    const small = await departure(tour, { capacity: 2 });
    expect(errorOf(await book(slugA, guestBody(small))).message).toBe('Only 2 seats are left.');
    const started = await departure(tour, { startsAt: new Date(Date.now() - 60_000) });
    expect((await book(slugA, guestBody(started))).status).toBe(409);
    const held = await departure(tour, { capacity: 6 });
    const privateRes = await request(app)
      .post(`/api/v1/organizations/${orgA}/bookings`)
      .set('cookie', staffCookie)
      .set('origin', WEB_ORIGIN)
      .send({
        idempotencyKey: randomUUID(),
        departureId: held,
        adults: 2,
        isPrivate: true,
        source: 'PHONE',
        guest: { name: 'Private Group', phone: '0917 222 3333' },
      });
    expect(privateRes.status).toBe(201);
    expect(errorOf(await book(slugA, guestBody(held, { adults: 1, children: 0 }))).message).toBe(
      'A private booking holds this departure.',
    );
  });

  it('refuses anything a guest may not set, and invalid details', async () => {
    const departureId = await departure(await service(orgA));
    const cases: object[] = [
      guestBody(departureId, { priceOverride: { amount: 1, reason: 'cheap' } }),
      guestBody(departureId, { source: 'AGENT' }),
      guestBody(departureId, { sourceNote: 'x' }),
      guestBody(departureId, { status: 'PENDING' }),
      guestBody(departureId, { guest: { name: 'A', phone: '0917 123 4567', role: 'x' } }),
      guestBody(departureId, { guest: { name: 'A' } }),
      guestBody(departureId, { adults: 0 }),
      guestBody(departureId, { idempotencyKey: 'nope' }),
    ];
    for (const body of cases) {
      const res = await book(slugA, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    expect(await seats(departureId)).toEqual({ seatsTaken: 0 });
  });

  it('refuses a cross-site request', async () => {
    const departureId = await departure(await service(orgA));
    const res = await request(app)
      .post(`/api/v1/public/organizations/${slugA}/bookings`)
      .set('origin', 'https://evil.example')
      .set('x-forwarded-for', nextClientIp())
      .send(guestBody(departureId));
    expect(res.status).toBe(403);
    expect(await seats(departureId)).toEqual({ seatsTaken: 0 });
  });
});

describe('idempotency and concurrency', () => {
  it('returns the same booking and link for a retry, and refuses a reused key with changes', async () => {
    const departureId = await departure(await service(orgA));
    const body = guestBody(departureId);
    const first = await booked(slugA, body);
    const again = await book(slugA, body);
    expect(again.status).toBe(200);
    expect(guestBookingResponseSchema.parse(again.body)).toEqual(first);
    expect(await seats(departureId)).toEqual({ seatsTaken: 3 });

    const changed = await book(slugA, { ...body, adults: 3 });
    expect(changed.status).toBe(409);
    expect(errorOf(changed).message).toBe(
      'This idempotency key was already used for another booking.',
    );
    expect(await seats(departureId)).toEqual({ seatsTaken: 3 });
  });

  it('never oversells when guests and staff race for the last seats', async () => {
    const departureId = await departure(await service(orgA), { capacity: 3 });
    const guests = Array.from({ length: 6 }, () =>
      book(slugA, guestBody(departureId, { adults: 1, children: 0 })),
    );
    const staffBookings = Array.from({ length: 3 }, () =>
      request(app)
        .post(`/api/v1/organizations/${orgA}/bookings`)
        .set('cookie', staffCookie)
        .set('origin', WEB_ORIGIN)
        .send({
          idempotencyKey: randomUUID(),
          departureId,
          adults: 1,
          source: 'WALK_IN',
          guest: { name: 'Walk In', phone: '0917 000 0000' },
        }),
    );
    const results = await Promise.all([...guests, ...staffBookings]);
    const statuses = results.map((r) => r.status);
    expect(statuses.filter((s) => s === 201)).toHaveLength(3);
    expect(statuses.filter((s) => s !== 201).every((s) => s === 409)).toBe(true);
    expect(await seats(departureId)).toEqual({ seatsTaken: 3 });
    expect(
      await db.booking.aggregate({ where: { departureId }, _sum: { seatsHeld: true } }),
    ).toEqual({ _sum: { seatsHeld: 3 } });
  });
});

describe('the booking link', () => {
  it('shows the booking only with its token; everything else is the same 404', async () => {
    const tour = await service(orgA);
    const { booking, token } = await booked(slugA, guestBody(await departure(tour)));
    const other = await booked(slugA, guestBody(await departure(tour)));

    const ok = await view(slugA, booking.reference, token);
    expect(ok.status).toBe(200);
    expect(guestBookingResponseSchema.parse(ok.body)).toEqual({ booking, token });
    // References are forgiving about case and spaces.
    expect((await view(slugA, booking.reference.toLowerCase(), token)).status).toBe(200);

    const refused = [
      await view(slugA, booking.reference, other.token),
      await view(
        slugA,
        booking.reference,
        `${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}`,
      ),
      await view(slugA, booking.reference, ''),
      await view(slugA, booking.reference),
      await view(slugA, booking.reference, [token, token]),
      await view(slugA, 'ZZZZZZZZ', token),
      await view(slugA, 'not-a-ref', token),
      await view(slugB, booking.reference, token),
    ];
    for (const res of refused) {
      expect(res.status).toBe(404);
      expect(errorOf(res)).toMatchObject({ code: 'NOT_FOUND', message: 'Booking not found' });
    }
  });

  it('keeps a staff price override and its reason private', async () => {
    const departureId = await departure(await service(orgA));
    const staffRes = await request(app)
      .post(`/api/v1/organizations/${orgA}/bookings`)
      .set('cookie', staffCookie)
      .set('origin', WEB_ORIGIN)
      .send({
        idempotencyKey: randomUUID(),
        departureId,
        adults: 2,
        source: 'AGENT',
        sourceNote: 'Secret Agent Co',
        guest: { name: 'Agent Guest', phone: '+63 917 765 4321' },
        notes: 'internal note',
        priceOverride: { amount: 200000, reason: 'agent net rate' },
      });
    expect(staffRes.status).toBe(201);
    const reference = bookingResponseSchema.parse(staffRes.body).booking.reference;
    const found = bookingLookupResponseSchema.parse(
      (await lookup(slugA, { reference, contact: '0917-765-4321' })).body,
    );
    const res = await view(slugA, reference, found.token);
    expect(res.status).toBe(200);
    const { booking } = guestBookingResponseSchema.parse(res.body);
    expect(booking.price).toEqual({ lines: [], payOnDayAmount: 40000, totalAmount: 240000 });
    for (const secret of ['agent net rate', 'Secret Agent', 'internal note', 'AGENT']) {
      expect(JSON.stringify(res.body)).not.toContain(secret);
    }
  });

  it('shows what is left to pay after staff record a payment', async () => {
    const { booking, token } = await booked(slugA, guestBody(await departure(await service(orgA))));
    const row = await db.booking.findUniqueOrThrow({
      where: { reference: booking.reference },
      select: { id: true },
    });
    const paid = await request(app)
      .post(`/api/v1/organizations/${orgA}/bookings/${row.id}/payments`)
      .set('cookie', staffCookie)
      .set('origin', WEB_ORIGIN)
      .send({ idempotencyKey: randomUUID(), amount: 100000, method: 'GCASH' });
    expect(paid.status).toBe(201);
    const after = guestBookingResponseSchema.parse(
      (await view(slugA, booking.reference, token)).body,
    );
    expect(after.booking.toPayAmount).toBe(booking.toPayAmount - 100000);
    expect(JSON.stringify(after)).not.toContain('GCASH');
  });
});

describe('finding a booking again', () => {
  it('finds it by reference and phone in any format, or email in any case', async () => {
    const { booking, token } = await booked(slugA, guestBody(await departure(await service(orgA))));
    for (const contact of [
      '0917 123 4567',
      '+63 917 123 4567',
      '09171234567',
      'JUAN@example.TEST',
    ]) {
      const res = await lookup(slugA, { reference: booking.reference.toLowerCase(), contact });
      expect(res.status, contact).toBe(200);
      expect(bookingLookupResponseSchema.parse(res.body)).toEqual({
        reference: booking.reference,
        token,
      });
    }
  });

  it('gives the same answer for a wrong contact, an unknown reference or another page', async () => {
    const { booking } = await booked(slugA, guestBody(await departure(await service(orgA))));
    const refused = [
      await lookup(slugA, { reference: booking.reference, contact: '0917 123 4568' }),
      await lookup(slugA, { reference: booking.reference, contact: '4567' }),
      await lookup(slugA, { reference: booking.reference, contact: 'other@example.test' }),
      await lookup(slugA, { reference: 'ZZZZZZZZ', contact: '0917 123 4567' }),
      await lookup(slugB, { reference: booking.reference, contact: '0917 123 4567' }),
    ];
    for (const res of refused) {
      expect(res.status).toBe(404);
      expect(errorOf(res)).toMatchObject({ code: 'NOT_FOUND', message: LOOKUP_NOT_FOUND });
    }
    expect((await lookup(slugA, { reference: 'short', contact: 'x' })).status).toBe(400);
    expect(
      (await lookup(slugA, { reference: booking.reference, contact: 'x', extra: 1 })).status,
    ).toBe(400);
  });
});

describe('rate limits', () => {
  it(`allows ${GUEST_BOOKINGS_PER_10_MINUTES} booking attempts per client per 10 minutes, invalid ones included`, async () => {
    const ip = nextClientIp();
    for (let i = 0; i < GUEST_BOOKINGS_PER_10_MINUTES; i++) {
      expect((await book(slugA, { invalid: true }, ip)).status).toBe(400);
    }
    const limited = await book(slugA, { invalid: true }, ip);
    expect(limited.status).toBe(429);
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
    expect((await book(slugA, { invalid: true })).status).toBe(400);
  });

  it(`allows ${LOOKUPS_PER_CLIENT_PER_15_MINUTES} lookups per client`, async () => {
    const ip = nextClientIp();
    // A different unknown reference each time, so only the per-client limit applies.
    const letters = 'ABCDEFGHJKLMNP';
    for (let i = 0; i < LOOKUPS_PER_CLIENT_PER_15_MINUTES; i++) {
      const res = await lookup(slugA, { reference: `ZZZZZZZ${letters[i]}`, contact: '0917' }, ip);
      expect(res.status).toBe(404);
    }
    const limited = await lookup(slugA, { reference: 'ZZZZZZYY', contact: '0917' }, ip);
    expect(limited.status).toBe(429);
  });

  it(`allows ${LOOKUPS_PER_REFERENCE_PER_15_MINUTES} lookups per reference, from any number of clients`, async () => {
    const { booking } = await booked(slugA, guestBody(await departure(await service(orgA))));
    for (let i = 0; i < LOOKUPS_PER_REFERENCE_PER_15_MINUTES; i++) {
      const res = await lookup(slugA, { reference: booking.reference, contact: `0918000${i}000` });
      expect(res.status).toBe(404);
    }
    // Even the right contact, from a new client, waits now: guessing is capped per booking.
    const limited = await lookup(slugA, { reference: booking.reference, contact: '0917 123 4567' });
    expect(limited.status).toBe(429);
  });

  it('counts only misses per reference, so the right contact keeps working', async () => {
    const { booking } = await booked(slugA, guestBody(await departure(await service(orgA))));
    for (let i = 0; i < LOOKUPS_PER_REFERENCE_PER_15_MINUTES + 3; i++) {
      const res = await lookup(slugA, { reference: booking.reference, contact: '0917 123 4567' });
      expect(res.status).toBe(200);
    }
  });
});

describe('the business is emailed about new online bookings (owner decisions, 2026-12-07)', () => {
  const slugC = `gc-${short}`;
  let orgC: string;
  let departureC: string;
  /** Guest email tests book here, so they leave departureC's online share alone. */
  let departureG: string;
  let ownerCookie: string;
  const addr = (who: string) => `notify-${who}-${tag}@example.test`;

  async function user(who: string, emailVerified: boolean) {
    const email = addr(who);
    userEmails.push(email);
    return (await createCredentialUser(auth, { email, password, name: who, emailVerified })).id;
  }
  const staffSentTo = (reference: string) =>
    emails.sent
      .filter(
        (m) => m.subject.startsWith('New online booking') && m.subject.includes(`(${reference})`),
      )
      .map((m) => m.to)
      .sort();
  const guestEmails = (reference: string) =>
    emails.sent.filter(
      (m) => m.subject.startsWith('Booking confirmed') && m.subject.includes(`(${reference})`),
    );
  const notified = () =>
    logs()
      .split('\n')
      .filter((l) => l.includes('"booking.notified"')).length;

  beforeAll(async () => {
    const owner = await user('owner', true);
    const admin = await user('admin', true);
    const pendingAdmin = await user('pending-admin', false);
    const staff = await user('staff', true);
    orgC = (
      await createOrganization(db, {
        name: `C ${tag}`,
        timezone: 'Asia/Manila',
        slug: slugC,
        ownerUserId: owner,
      })
    ).id;
    orgIds.push(orgC);
    await db.membership.createMany({
      data: [
        { organizationId: orgC, userId: admin, role: 'ADMIN' },
        { organizationId: orgC, userId: pendingAdmin, role: 'ADMIN' },
        { organizationId: orgC, userId: staff, role: 'STAFF' },
      ],
    });
    departureC = await departure(await service(orgC), { org: orgC });
    departureG = await departure(await service(orgC), { org: orgC, capacity: 20 });
    const res = await request(app)
      .post('/api/auth/sign-in/email')
      .set('x-forwarded-for', nextClientIp())
      .set('origin', WEB_ORIGIN)
      .send({ email: addr('owner'), password });
    const setCookie = res.headers['set-cookie'] as unknown as string[];
    ownerCookie = (setCookie.find((h) => h.startsWith('better-auth.session_token=')) ?? '').split(
      ';',
    )[0]!;
  });

  it('emails the verified owner and admins once, with the guest and a link to the booking', async () => {
    const body = guestBody(departureC);
    const { booking } = await booked(slugC, body);
    await vi.waitFor(() => expect(staffSentTo(booking.reference)).toHaveLength(2));
    // Not staff, not the admin who has not accepted, not the other organizations' owner.
    expect(staffSentTo(booking.reference)).toEqual([addr('admin'), addr('owner')].sort());
    const row = await db.booking.findFirstOrThrow({
      where: { organizationId: orgC, reference: booking.reference },
      select: { id: true },
    });
    const message = emails.sent.find((m) => m.subject.includes(`(${booking.reference})`))!;
    expect(message.text).toContain('Guest: Juan Dela Cruz');
    expect(message.text).toContain('Phone: 0917 123 4567');
    expect(message.text).toContain(`${WEB_ORIGIN}/o/${orgC}/bookings/${row.id}`);
    expect(message.text).not.toContain('Vegetarian');
    expect(message.text).not.toContain('?t=');

    // The same request again returns the same booking and sends nothing more.
    const before = notified();
    const again = await book(slugC, body);
    expect(again.status).toBe(200);
    await new Promise((r) => setTimeout(r, 300));
    expect(staffSentTo(booking.reference)).toHaveLength(2);
    expect(notified()).toBe(before);
  });

  it('emails the guest once, with a link that opens their booking (owner decisions, 2026-12-08)', async () => {
    const guestEmail = `guest-${tag}@example.test`;
    const body = guestBody(departureG, {
      guest: { name: 'Juan Dela Cruz', phone: '0917 123 4567', email: guestEmail },
    });
    const { booking, token } = await booked(slugC, body);
    await vi.waitFor(() => expect(guestEmails(booking.reference)).toHaveLength(1));
    const message = guestEmails(booking.reference)[0]!;
    expect(message.to).toBe(guestEmail);
    expect(message.html).toContain('View your booking');
    expect(message.text).not.toContain('Vegetarian');
    expect(message.text).not.toContain('0917');
    const link = message.text.split('\n').find((l) => l.includes('/bookings/'))!;
    const parsed = new URL(link);
    expect(`${parsed.origin}${parsed.pathname}`).toBe(
      `${WEB_ORIGIN}/b/${slugC}/bookings/${booking.reference}`,
    );
    expect(parsed.searchParams.get('t')).toBe(token);
    const opened = await view(slugC, booking.reference, parsed.searchParams.get('t')!);
    expect(opened.status).toBe(200);
    // A replay sends no second email.
    expect((await book(slugC, body)).status).toBe(200);
    await new Promise((r) => setTimeout(r, 300));
    expect(guestEmails(booking.reference)).toHaveLength(1);
  });

  it("sends the guest's email under the business's name, in its website's look (owner decision, 2026-12-13)", async () => {
    // No website and no contact email: Kumpas's blue, and no Reply-To.
    const plain = await booked(
      slugC,
      guestBody(departureG, {
        guest: {
          name: 'Juan Dela Cruz',
          phone: '0917 123 4567',
          email: `plain-${tag}@example.test`,
        },
      }),
    );
    await vi.waitFor(() => expect(guestEmails(plain.booking.reference)).toHaveLength(1));
    const first = guestEmails(plain.booking.reference)[0]!;
    expect(first.senderName).toBe(`C ${tag}`);
    expect(first.replyTo).toBeUndefined();
    expect(first.html).toContain(`C ${tag}`);
    expect(first.html).not.toContain('Business in Motion');
    expect(first.html).toMatch(/background-color:#2563eb/i);

    // A published "Sunset", "Classic" website and a contact email: its colour, a serif heading,
    // and replies to the business.
    await db.organization.update({ where: { id: orgC }, data: { plan: 'WEBSITE' } });
    const content = {
      ...defaultWebsiteContent(`C ${tag}`, null),
      brandColour: 'sunset' as const,
      fontPairing: 'classic' as const,
    };
    await db.organizationSite.create({
      data: {
        organizationId: orgC,
        draft: content,
        published: content,
        live: true,
        publishedAt: new Date(),
      },
    });
    await db.organizationProfile.create({
      data: { organizationId: orgC, contactEmail: `hello-${tag}@example.test` },
    });
    try {
      const themed = await booked(
        slugC,
        guestBody(departureG, {
          guest: {
            name: 'Juan Dela Cruz',
            phone: '0917 123 4567',
            email: `themed-${tag}@example.test`,
          },
        }),
      );
      await vi.waitFor(() => expect(guestEmails(themed.booking.reference)).toHaveLength(1));
      const message = guestEmails(themed.booking.reference)[0]!;
      expect(message.senderName).toBe(`C ${tag}`);
      expect(message.replyTo).toBe(`hello-${tag}@example.test`);
      expect(message.html).toMatch(/background-color:#c2410c/i);
      expect(message.html).toContain('Georgia');
      expect(message.html).not.toMatch(/<img/i);
      // The business's own emails about the booking stay in Kumpas's look.
      const staff = await vi.waitFor(() => {
        const found = emails.sent.find(
          (m) => m.to === addr('owner') && m.subject.includes(`(${themed.booking.reference})`),
        );
        if (!found) throw new Error('No staff email yet');
        return found;
      });
      expect(staff.senderName).toBeUndefined();
      expect(staff.html).toContain('Business in Motion');
    } finally {
      await db.organizationProfile.delete({ where: { organizationId: orgC } });
      await db.organizationSite.delete({ where: { organizationId: orgC } });
      await db.organization.update({ where: { id: orgC }, data: { plan: 'BOOKING_PAGE' } });
    }
  });

  it('emails no guest who gave no address', async () => {
    const { booking } = await booked(
      slugC,
      guestBody(departureG, { guest: { name: 'No Email', phone: '0917 222 3333' } }),
    );
    await vi.waitFor(() => expect(staffSentTo(booking.reference)).toHaveLength(2));
    await new Promise((r) => setTimeout(r, 200));
    expect(guestEmails(booking.reference)).toHaveLength(0);
  });

  it('sends nothing for a booking staff enter', async () => {
    const before = emails.sent.length;
    const res = await request(app)
      .post(`/api/v1/organizations/${orgC}/bookings`)
      .set('origin', WEB_ORIGIN)
      .set('cookie', ownerCookie)
      .send({
        idempotencyKey: randomUUID(),
        departureId: departureC,
        adults: 1,
        source: 'WALK_IN',
        guest: { name: 'Walk In', phone: '0917 000 0000' },
      });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    await new Promise((r) => setTimeout(r, 300));
    expect(emails.sent.length).toBe(before);
  });

  it('a failed email does not undo the booking, and the log has no guest details', async () => {
    const failing = buildTestApp({
      db,
      emailSender: {
        send: () => Promise.reject(new EmailSendError('Email provider answered 500', 500)),
      },
    });
    const res = await request(failing.app)
      .post(`/api/v1/public/organizations/${slugC}/bookings`)
      .set('origin', WEB_ORIGIN)
      .set('x-forwarded-for', nextClientIp())
      .send(guestBody(departureC, { guest: { name: 'Maria Santos', phone: '0918 765 4321' } }));
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const { booking, token } = guestBookingResponseSchema.parse(res.body);
    expect(token.length).toBeGreaterThan(0);
    expect(booking.status).toBe('CONFIRMED');
    await vi.waitFor(() => expect(failing.logs()).toContain('"booking.notification_failed"'));
    const line = failing
      .logs()
      .split('\n')
      .find((l) => l.includes('"booking.notification_failed"'))!;
    expect(line).toContain('"failed":2');
    expect(line).toContain('Email provider answered 500');
    expect(failing.logs()).not.toContain('Maria');
    expect(failing.logs()).not.toContain('0918');
  });
});
