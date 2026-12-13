import { randomUUID } from 'node:crypto';
import { createCredentialUser } from '@agova/auth';
import {
  bookingResponseSchema,
  bookingsResponseSchema,
  errorResponseSchema,
} from '@agova/validation';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggableError } from '../../src/errors';
import { createOrganization } from '../../src/organizations/service';
import { buildTestApp, nextClientIp, WEB_ORIGIN } from '../helpers';
import { integrationDb } from './db';

// Bookings (ADR-0004, booking slice 1, part 5) against real PostgreSQL, including concurrent
// bookings for the last seats.
//   Org A (Asia/Manila, PHP): owner, staff.   Org B: ownerB.   outsider: no membership.
const db = integrationDb();
const { app, auth, logs } = buildTestApp({ db });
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

let owner: Person, staff: Person, ownerB: Person, outsider: Person;
let orgA: string, orgB: string;

const DAY = 86400000;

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
      ...extra,
    },
  });
  return row.id;
}

async function feedService(org = orgA): Promise<string> {
  return service(org, {
    fees: {
      create: [
        {
          name: 'Environmental fee',
          amount: 20000,
          collection: 'PAY_ON_DAY',
          position: 0,
        },
        {
          name: 'Boat fee',
          amount: 5000,
          collection: 'INCLUDED',
          position: 1,
        },
      ],
    },
  });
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

beforeAll(async () => {
  [owner, staff, ownerB, outsider] = (await Promise.all(
    ['owner', 'staff', 'ownerb', 'outsider'].map(person),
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
  await db.membership.create({ data: { organizationId: orgA, userId: staff.id, role: 'STAFF' } });
});

afterAll(async () => {
  // Bookings keep their departures (ON DELETE RESTRICT), so they go first.
  await db.booking.deleteMany({ where: { organizationId: { in: orgIds } } });
  await db.organization.deleteMany({ where: { id: { in: orgIds } } });
  await db.user.deleteMany({ where: { email: { in: userEmails } } });
  await db.$disconnect();
});

const base = (org: string) => `/api/v1/organizations/${org}/bookings`;

function booking(departureId: string, extra: object = {}) {
  return {
    idempotencyKey: randomUUID(),
    departureId,
    adults: 1,
    source: 'WALK_IN',
    guest: { name: 'Juan Dela Cruz', phone: '0917 123 4567' },
    ...extra,
  };
}
function create(who: Person, body: object, org = orgA) {
  return request(app)
    .post(base(org))
    .set('origin', WEB_ORIGIN)
    .set('cookie', who.cookie)
    .send(body);
}
function post(who: Person, path: string, body: object, org = orgA) {
  return request(app)
    .post(`${base(org)}${path}`)
    .set('origin', WEB_ORIGIN)
    .set('cookie', who.cookie)
    .send(body);
}
function patch(who: Person, path: string, body: object, org = orgA) {
  return request(app)
    .patch(`${base(org)}${path}`)
    .set('origin', WEB_ORIGIN)
    .set('cookie', who.cookie)
    .send(body);
}
function get(who: Person, path = '', query: Record<string, string> = {}, org = orgA) {
  return request(app)
    .get(`${base(org)}${path}`)
    .query(query)
    .set('cookie', who.cookie);
}
async function created(who: Person, body: object, org = orgA) {
  const res = await create(who, body, org);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return bookingResponseSchema.parse(res.body).booking;
}
function errorOf(res: request.Response) {
  return errorResponseSchema.parse(res.body).error;
}
async function seats(departureId: string) {
  return db.departure.findUniqueOrThrow({
    where: { id: departureId },
    select: { seatsTaken: true, isPrivate: true, capacity: true },
  });
}
/** seatsTaken must equal the seats held by the departure's seat-holding bookings. */
async function expectSeatsConsistent(departureId: string) {
  const [row] = await db.$queryRaw<{ taken: number; held: number }[]>`
    SELECT d."seatsTaken" AS taken,
           COALESCE((SELECT SUM(b."seatsHeld")::int FROM booking b
                     WHERE b."departureId" = d.id
                       AND b.status IN ('PENDING', 'CONFIRMED', 'COMPLETED', 'NO_SHOW')), 0) AS held
    FROM departure d WHERE d.id = ${departureId}::uuid`;
  expect(row).toBeDefined();
  expect(row?.taken).toBe(row?.held);
  return row?.taken ?? 0;
}

describe('creating bookings', () => {
  it('confirms a staff booking, prices it, and takes its seats', async () => {
    const serviceId = await feedService();
    const departureId = await departure(serviceId);
    const res = await create(
      staff,
      booking(departureId, {
        adults: 2,
        children: 1,
        infants: 1,
        source: 'HOTEL',
        sourceNote: 'Hotel Rosario',
        guest: { name: '  Maria Santos ', phone: '+63 917 123 4567', email: 'Maria@Example.TEST' },
        notes: 'Vegetarian lunch.\nPick up at 7:30.',
      }),
    );
    expect(res.status).toBe(201);
    const b = bookingResponseSchema.parse(res.body).booking;
    expect(b.reference).toMatch(/^[2-9A-HJ-NP-Z]{8}$/);
    expect(b).toMatchObject({
      status: 'CONFIRMED',
      holdExpiresAt: null,
      adults: 2,
      children: 1,
      infants: 1,
      isPrivate: false,
      seatsHeld: 4,
      source: 'HOTEL',
      sourceNote: 'Hotel Rosario',
      guest: { name: 'Maria Santos', phone: '+63 917 123 4567', email: 'maria@example.test' },
      currency: 'PHP',
      createdBy: { id: staff.id, name: 'staff Person' },
    });
    expect(b.departure).toMatchObject({ id: departureId, serviceId });
    // 2 × 1,400 + 1 × 1,000 + infant 0 = 3,800; fees for 3 payers: 600 on the day, 150 included.
    expect(b.price).toMatchObject({
      listPriceAmount: 380000,
      priceAmount: 380000,
      includedFeesAmount: 15000,
      payOnDayAmount: 60000,
      totalAmount: 440000,
      overrideReason: null,
    });
    expect(b.price.lines.map((l) => [l.kind, l.quantity, l.amount])).toEqual([
      ['ADULT', 2, 280000],
      ['CHILD', 1, 100000],
      ['INFANT', 1, 0],
      ['FEE', 3, 60000],
      ['FEE', 3, 15000],
    ]);
    expect(b.history).toEqual([
      expect.objectContaining({
        fromStatus: null,
        toStatus: 'CONFIRMED',
        reason: null,
        changedBy: { id: staff.id, name: 'staff Person' },
      }),
    ]);
    expect(await seats(departureId)).toMatchObject({ seatsTaken: 4, isPrivate: false });
    await expectSeatsConsistent(departureId);
    // Logs carry ids only, never guest details.
    expect(logs()).toContain(b.id);
    for (const secret of ['Maria Santos', '917 123 4567', 'maria@example.test', 'Vegetarian']) {
      expect(logs()).not.toContain(secret);
    }
  });

  it('keeps the price it was sold at when the service changes', async () => {
    const serviceId = await feedService();
    const b = await created(owner, booking(await departure(serviceId)));
    await db.service.update({
      where: { id: serviceId },
      data: { adultPrice: 999900, name: 'Renamed' },
    });
    await db.serviceFee.deleteMany({ where: { serviceId } });
    const again = bookingResponseSchema.parse((await get(owner, `/${b.id}`)).body).booking;
    expect(again.price).toEqual(b.price);
    expect(again.price.serviceName).not.toBe('Renamed');
  });

  it('replaces the price with an override and still adds the fees paid on the day', async () => {
    const departureId = await departure(await feedService());
    const b = await created(
      staff,
      booking(departureId, {
        adults: 4,
        source: 'AGENT',
        priceOverride: { amount: 400000, reason: 'Agent net rate' },
      }),
    );
    expect(b.price).toMatchObject({
      listPriceAmount: 560000,
      priceAmount: 400000,
      payOnDayAmount: 80000,
      totalAmount: 480000,
      overrideReason: 'Agent net rate',
    });
    const noReason = await create(staff, booking(departureId, { priceOverride: { amount: 100 } }));
    expect(noReason.status).toBe(400);
    const blankReason = await create(
      staff,
      booking(departureId, { priceOverride: { amount: 100, reason: '  ' } }),
    );
    expect(errorOf(blankReason).message).toBe('Give a reason for the price.');
  });

  it('books a private trip on an empty departure, taking every seat', async () => {
    const departureId = await departure(await service(orgA), { capacity: 12 });
    const b = await created(
      staff,
      booking(departureId, { adults: 3, infants: 1, isPrivate: true }),
    );
    expect(b).toMatchObject({ isPrivate: true, seatsHeld: 12 });
    expect(b.price.lines[0]).toMatchObject({ kind: 'PRIVATE', amount: 900000 });
    expect(await seats(departureId)).toMatchObject({ seatsTaken: 12, isPrivate: true });

    const shared = await create(staff, booking(departureId));
    expect(shared.status).toBe(409);
    expect(errorOf(shared).message).toBe('A private booking holds this departure.');
    await expectSeatsConsistent(departureId);
  });

  it('refuses a private trip once seats are booked, or for a group larger than the boat', async () => {
    const departureId = await departure(await service(orgA), { capacity: 5 });
    const tooBig = await create(staff, booking(departureId, { adults: 6, isPrivate: true }));
    expect(tooBig.status).toBe(409);
    expect(errorOf(tooBig).message).toBe('This departure has 5 seats, fewer than the group of 6.');
    await created(staff, booking(departureId));
    const res = await create(staff, booking(departureId, { isPrivate: true }));
    expect(res.status).toBe(409);
    expect(errorOf(res).message).toContain('A private trip needs every seat free.');
    expect(await seats(departureId)).toMatchObject({ seatsTaken: 1, isPrivate: false });
  });

  it('refuses more people than the seats left', async () => {
    const departureId = await departure(await service(orgA), { capacity: 3 });
    await created(staff, booking(departureId));
    const res = await create(staff, booking(departureId, { adults: 2, infants: 1 }));
    expect(res.status).toBe(409);
    expect(errorOf(res).message).toBe('Only 2 seats are left.');
    await created(staff, booking(departureId, { adults: 2 }));
    const full = await create(staff, booking(departureId));
    expect(errorOf(full).message).toBe('This departure is full.');
    expect(await seats(departureId)).toMatchObject({ seatsTaken: 3 });
  });

  it('refuses what the service does not offer', async () => {
    const serviceId = await service(orgA, {
      childPrice: null,
      infantPrice: null,
      privatePrice: null,
    });
    const departureId = await departure(serviceId);
    for (const [extra, message] of [
      [{ children: 1 }, 'This service does not take children.'],
      [{ infants: 1 }, 'This service does not take infants.'],
      [{ isPrivate: true }, 'This service has no private option.'],
      [{ isPrivate: true, children: 1 }, 'This service does not take children.'],
    ] as const) {
      const res = await create(staff, booking(departureId, extra));
      expect(res.status).toBe(400);
      expect(errorOf(res).message).toBe(message);
    }
    expect(await seats(departureId)).toMatchObject({ seatsTaken: 0 });
  });

  it('refuses cancelled and started departures and archived services, and books drafts', async () => {
    const serviceId = await service(orgA);
    const cancelled = await departure(serviceId);
    await db.departure.update({ where: { id: cancelled }, data: { status: 'CANCELLED' } });
    expect(errorOf(await create(staff, booking(cancelled))).message).toBe(
      'This departure is cancelled.',
    );

    const started = await departure(serviceId, { startsAt: new Date(Date.now() - 60000) });
    const res = await create(staff, booking(started));
    expect(res.status).toBe(409);
    expect(errorOf(res).message).toBe('This departure has started. Bookings close at the start.');

    const archivedService = await service(orgA, { status: 'ARCHIVED' });
    const archived = await create(staff, booking(await departure(archivedService)));
    expect(archived.status).toBe(409);
    expect(errorOf(archived).message).toContain('archived');

    const draft = await service(orgA, { status: 'DRAFT' });
    await created(staff, booking(await departure(draft)));
  });

  it('validates the request', async () => {
    const departureId = await departure(await service(orgA));
    const cases: [object, string][] = [
      [booking(departureId, { adults: 0 }), 'Add at least one adult.'],
      [booking(departureId, { adults: 300, children: 201 }), 'Use at most 500 people.'],
      [
        booking(departureId, { guest: { name: ' ', phone: '0917 123 4567' } }),
        "Enter the guest's name.",
      ],
      [
        booking(departureId, { guest: { name: 'A\nB', phone: '0917 123 4567' } }),
        'Use letters, numbers and punctuation only, on one line.',
      ],
      [
        booking(departureId, { guest: { name: 'A', phone: 'call me' } }),
        'Use digits, spaces, +, ( ) and - only.',
      ],
      [booking(departureId, { guest: { name: 'A', phone: '12345' } }), 'Use 7 to 15 digits.'],
      [
        booking(departureId, { guest: { name: 'A', phone: '09171234567', email: 'nope' } }),
        'Enter a valid email address.',
      ],
      [booking(departureId, { source: 'WEBSITE' }), ''],
      // Only the public booking page makes ONLINE bookings (ADR-0004 slice 2).
      [booking(departureId, { source: 'ONLINE' }), ''],
      [
        booking(departureId, { notes: 'x‮y' }),
        'Remove control and invisible formatting characters.',
      ],
      [booking('not-a-uuid'), ''],
    ];
    for (const [body, message] of cases) {
      const res = await create(staff, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      if (message) expect(errorOf(res).message).toBe(message);
    }
    expect(await seats(departureId)).toMatchObject({ seatsTaken: 0 });
  });
});

describe('access', () => {
  it('lets every role of the organization book; others get 404', async () => {
    const departureId = await departure(await service(orgA));
    await created(owner, booking(departureId));
    await created(staff, booking(departureId));
    expect((await create(outsider, booking(departureId))).status).toBe(404);
    expect((await create(ownerB, booking(departureId))).status).toBe(404);
  });

  it("does not book another organization's departure or read its bookings", async () => {
    const departureB = await departure(await service(orgB), { org: orgB });
    const res = await create(owner, booking(departureB));
    expect(res.status).toBe(404);
    expect(errorOf(res).message).toBe('Departure not found');
    expect(await seats(departureB)).toMatchObject({ seatsTaken: 0 });

    const own = await created(ownerB, booking(departureB), orgB);
    expect((await get(owner, `/${own.id}`)).status).toBe(404);
    expect((await post(owner, `/${own.id}/cancel`, { reason: 'x' })).status).toBe(404);
    expect((await post(owner, `/${own.id}/status`, { status: 'NO_SHOW' })).status).toBe(404);
    expect(
      bookingResponseSchema.parse((await get(ownerB, `/${own.id}`, {}, orgB)).body).booking.status,
    ).toBe('CONFIRMED');
    expect((await get(ownerB, `/${own.id}`, {}, orgA)).status).toBe(404);
    expect((await get(owner, '/not-a-uuid')).status).toBe(404);
    const list = bookingsResponseSchema.parse(
      (await get(owner, '', { from: '2020-01-01', to: '2020-03-31' })).body,
    );
    expect(list.bookings).toEqual([]);
  });

  it('needs a signed-in member and the web origin for changes', async () => {
    const departureId = await departure(await service(orgA));
    expect(
      (await request(app).get(base(orgA)).query({ from: '2027-01-01', to: '2027-01-02' })).status,
    ).toBe(401);
    const noOrigin = await request(app)
      .post(base(orgA))
      .set('cookie', staff.cookie)
      .send(booking(departureId));
    expect(noOrigin.status).toBe(403);
    expect(await seats(departureId)).toMatchObject({ seatsTaken: 0 });
  });

  it("refuses at the database a booking that points at another organization's departure", async () => {
    const departureB = await departure(await service(orgB), { org: orgB });
    await expect(
      db.booking.create({
        data: {
          organizationId: orgA,
          departureId: departureB,
          idempotencyKey: randomUUID(),
          reference: 'ABCDEFGH',
          status: 'CONFIRMED',
          adults: 1,
          seatsHeld: 1,
          source: 'OTHER',
          guestName: 'X',
          guestPhone: '09171234567',
          currency: 'PHP',
          priceLines: [],
          serviceName: 'X',
          listPriceAmount: 0,
          priceAmount: 0,
          includedFeesAmount: 0,
          payOnDayAmount: 0,
          totalAmount: 0,
        },
      }),
    ).rejects.toThrow();
  });

  it('refuses at the database a changed price without a reason, and seats that do not match', async () => {
    const departureId = await departure(await service(orgA));
    const row = {
      organizationId: orgA,
      departureId,
      status: 'CONFIRMED' as const,
      adults: 2,
      seatsHeld: 2,
      source: 'OTHER' as const,
      guestName: 'X',
      guestPhone: '09171234567',
      currency: 'PHP',
      priceLines: [],
      serviceName: 'X',
      listPriceAmount: 100,
      priceAmount: 100,
      includedFeesAmount: 0,
      payOnDayAmount: 0,
      totalAmount: 100,
    };
    await expect(
      db.booking.create({
        data: {
          ...row,
          idempotencyKey: randomUUID(),
          reference: 'ZZZZZZZ2',
          priceAmount: 50,
          totalAmount: 50,
        },
      }),
    ).rejects.toThrow();
    await expect(
      db.booking.create({
        data: { ...row, idempotencyKey: randomUUID(), reference: 'ZZZZZZZ3', seatsHeld: 1 },
      }),
    ).rejects.toThrow();
    await expect(
      db.booking.create({
        data: { ...row, idempotencyKey: randomUUID(), reference: 'ZZZZZZZ4', totalAmount: 99 },
      }),
    ).rejects.toThrow();
    await expect(
      db.booking.create({
        data: { ...row, idempotencyKey: randomUUID(), reference: 'ZZZZZZZ5', status: 'PENDING' },
      }),
    ).rejects.toThrow();
    await expect(
      db.booking.create({ data: { ...row, idempotencyKey: randomUUID(), reference: 'zzzzzzz6' } }),
    ).rejects.toThrow();
    // The same row with nothing wrong saves, so each refusal above is its check's.
    const ok = await db.booking.create({
      data: { ...row, idempotencyKey: randomUUID(), reference: 'ZZZZZZZ7' },
    });
    await db.booking.delete({ where: { id: ok.id } });
  });
});

describe('error logs', () => {
  it("keeps Prisma's error kind and constraint but not the guest details it quotes", async () => {
    const departureId = await departure(await service(orgA));
    const errors: unknown[] = [];
    const guest = { guestName: 'Maria Santos', guestPhone: '0917 123 4567', notes: 'Room 12' };
    const row = {
      organizationId: orgA,
      departureId,
      idempotencyKey: randomUUID(),
      reference: 'QQQQQQQ2',
      status: 'CONFIRMED' as const,
      adults: 1,
      seatsHeld: 1,
      source: 'OTHER' as const,
      currency: 'PHP',
      priceLines: [],
      serviceName: 'X',
      listPriceAmount: 0,
      priceAmount: 0,
      includedFeesAmount: 0,
      payOnDayAmount: 0,
      totalAmount: 0,
      ...guest,
    };
    // A validation error quotes the request; a CHECK violation can quote the failing row.
    await db.booking
      .create({ data: { ...row, unknownField: 1 } as never })
      .catch((e: unknown) => errors.push(e));
    await db.booking
      .create({ data: { ...row, seatsHeld: 2 } })
      .catch((e: unknown) => errors.push(e));
    expect(errors).toHaveLength(2);
    // The validation error quotes the guest's details; the CHECK error may not, today.
    expect(JSON.stringify(errors[0], Object.getOwnPropertyNames(errors[0]))).toContain(
      'Maria Santos',
    );
    expect(JSON.stringify(loggableError(errors[1]))).toContain('P2');
    for (const err of errors) {
      const logged = JSON.stringify(loggableError(err));
      expect(logged).toContain('PrismaClient');
      for (const secret of Object.values(guest)) expect(logged).not.toContain(secret);
    }
  });
});

describe('listing bookings', () => {
  it('lists by the local date of the departure, with filters', async () => {
    const serviceId = await service(orgA);
    const otherService = await service(orgA);
    // 2027-05-01 00:30 in Manila is 2027-04-30 16:30 UTC.
    const early = await departure(serviceId, { startsAt: new Date('2027-04-30T16:30:00Z') });
    const late = await departure(otherService, { startsAt: new Date('2027-05-01T15:30:00Z') });
    const next = await departure(serviceId, { startsAt: new Date('2027-05-01T16:30:00Z') });
    const a = await created(staff, booking(early));
    const b = await created(staff, booking(late));
    await created(staff, booking(next));
    await post(staff, `/${b.id}/cancel`, { reason: 'Changed plans' });

    const day = bookingsResponseSchema.parse(
      (await get(staff, '', { from: '2027-05-01', to: '2027-05-01' })).body,
    );
    expect(day.bookings.map((x) => x.id)).toEqual([a.id, b.id]);
    expect(day.bookings[0]?.departure).toMatchObject({
      localDate: '2027-05-01',
      localTime: '00:30',
    });
    expect(day.truncated).toBe(false);

    const filtered = async (query: Record<string, string>) =>
      bookingsResponseSchema.parse(
        (await get(staff, '', { from: '2027-05-01', to: '2027-05-02', ...query })).body,
      ).bookings.length;
    expect(await filtered({})).toBe(3);
    expect(await filtered({ serviceId })).toBe(2);
    expect(await filtered({ departureId: late })).toBe(1);
    expect(await filtered({ status: 'CANCELLED' })).toBe(1);
    expect((await get(staff, '', { from: '2027-05-02', to: '2027-05-01' })).status).toBe(400);
    expect((await get(staff, '', { from: '2027-01-01', to: '2027-12-31' })).status).toBe(400);
    expect((await get(staff, '', { from: '2027-05-01' })).status).toBe(400);
  });

  it('pages, searches and takes several statuses', async () => {
    const serviceId = await service(orgA);
    const first = await departure(serviceId, { startsAt: new Date('2027-06-01T01:00:00Z') });
    const second = await departure(serviceId, { startsAt: new Date('2027-06-02T01:00:00Z') });
    const ana = await created(
      staff,
      booking(first, { guest: { name: 'Ana Reyes', phone: '0917 555 0001', email: 'ana@x.ph' } }),
    );
    const ben = await created(
      staff,
      booking(first, { guest: { name: 'Ben Santos', phone: '0917 555 0002' } }),
    );
    const cara = await created(
      staff,
      booking(second, { guest: { name: 'Cara Lim', phone: '0917 555 0003' } }),
    );
    await post(staff, `/${ben.id}/cancel`, { reason: 'Changed plans' });
    const range = { from: '2027-06-01', to: '2027-06-02' };
    const list = async (query: Record<string, string>) =>
      bookingsResponseSchema.parse((await get(staff, '', { ...range, ...query })).body);

    const one = await list({ page: '1', pageSize: '2' });
    expect(one.bookings.map((x) => x.id)).toEqual([ana.id, ben.id]);
    expect(one).toMatchObject({ total: 3, truncated: false });
    const two = await list({ page: '2', pageSize: '2' });
    expect(two.bookings.map((x) => x.id)).toEqual([cara.id]);
    expect(two.total).toBe(3);
    expect((await list({ page: '3', pageSize: '2' })).bookings).toEqual([]);
    // Without a page, no count.
    expect((await list({})).total).toBeUndefined();

    expect((await list({ q: 'ana' })).bookings.map((x) => x.id)).toEqual([ana.id]);
    expect((await list({ q: 'ANA@X' })).bookings.map((x) => x.id)).toEqual([ana.id]);
    expect((await list({ q: '555 0003' })).bookings.map((x) => x.id)).toEqual([cara.id]);
    expect((await list({ q: cara.reference.toLowerCase() })).bookings.map((x) => x.id)).toEqual([
      cara.id,
    ]);
    expect((await list({ q: '   ' })).bookings).toHaveLength(3);
    expect((await list({ q: 'nobody', page: '1' })).total).toBe(0);

    expect((await list({ status: 'CONFIRMED,PENDING', page: '1' })).total).toBe(2);
    expect((await list({ status: 'CANCELLED' })).bookings.map((x) => x.id)).toEqual([ben.id]);

    for (const bad of [
      { status: 'CONFIRMED,NOPE' } as Record<string, string>,
      { status: '' },
      { page: '0' },
      { page: 'x' },
      { pageSize: '101' },
      { q: 'x'.repeat(101) },
    ]) {
      expect((await get(staff, '', { ...range, ...bad })).status, JSON.stringify(bad)).toBe(400);
    }
    // Another organization's bookings never show, whatever the search.
    const other = bookingsResponseSchema.parse(
      (await get(ownerB, '', { ...range, q: 'Ana', page: '1' }, orgB)).body,
    );
    expect(other).toMatchObject({ bookings: [], total: 0 });
  });
});

describe('cancelling bookings', () => {
  it('gives the seats back, records why, and changes nothing the second time', async () => {
    const departureId = await departure(await service(orgA), { capacity: 4 });
    const b = await created(staff, booking(departureId, { adults: 3 }));
    const res = await post(staff, `/${b.id}/cancel`, { reason: 'Weather' });
    expect(res.status).toBe(200);
    const cancelled = bookingResponseSchema.parse(res.body).booking;
    expect(cancelled.status).toBe('CANCELLED');
    expect(cancelled.history.map((h) => [h.fromStatus, h.toStatus, h.reason])).toEqual([
      [null, 'CONFIRMED', null],
      ['CONFIRMED', 'CANCELLED', 'Weather'],
    ]);
    expect(await seats(departureId)).toMatchObject({ seatsTaken: 0 });

    const again = await post(staff, `/${b.id}/cancel`, { reason: 'Again' });
    expect(again.status).toBe(200);
    expect(bookingResponseSchema.parse(again.body).booking.history).toHaveLength(2);
    expect(await seats(departureId)).toMatchObject({ seatsTaken: 0 });
    expect((await post(staff, `/${b.id}/cancel`, {})).status).toBe(400);
  });

  it('frees a private departure for other bookings', async () => {
    const departureId = await departure(await service(orgA), { capacity: 8 });
    const b = await created(staff, booking(departureId, { adults: 2, isPrivate: true }));
    await post(staff, `/${b.id}/cancel`, { reason: 'Guest cancelled' });
    expect(await seats(departureId)).toMatchObject({ seatsTaken: 0, isPrivate: false });
    await created(staff, booking(departureId, { adults: 8 }));
    await expectSeatsConsistent(departureId);
  });

  it('lets the departure be cancelled once its bookings are, but never deleted', async () => {
    const departureId = await departure(await service(orgA));
    const b = await created(staff, booking(departureId));
    const departures = `/api/v1/organizations/${orgA}/departures/${departureId}`;
    const early = await request(app)
      .post(`${departures}/cancel`)
      .set('origin', WEB_ORIGIN)
      .set('cookie', owner.cookie);
    expect(early.status).toBe(409);
    await post(staff, `/${b.id}/cancel`, { reason: 'Weather' });
    const del = await request(app)
      .delete(departures)
      .set('origin', WEB_ORIGIN)
      .set('cookie', owner.cookie);
    expect(del.status).toBe(409);
    expect(errorOf(del).message).toContain('kept as a record');
    const cancel = await request(app)
      .post(`${departures}/cancel`)
      .set('origin', WEB_ORIGIN)
      .set('cookie', owner.cookie);
    expect(cancel.status).toBe(200);
  });
});

describe('marking attendance', () => {
  it('marks completed or no-show only after the start, and keeps the seats', async () => {
    const departureId = await departure(await service(orgA));
    const b = await created(staff, booking(departureId, { adults: 2 }));
    const early = await post(staff, `/${b.id}/status`, { status: 'COMPLETED' });
    expect(early.status).toBe(409);
    expect(errorOf(early).message).toBe('This departure has not started yet.');

    await db.departure.update({
      where: { id: departureId },
      data: { startsAt: new Date(Date.now() - 3600000) },
    });
    const done = await post(staff, `/${b.id}/status`, { status: 'COMPLETED' });
    expect(done.status).toBe(200);
    expect(bookingResponseSchema.parse(done.body).booking.status).toBe('COMPLETED');
    const fixed = bookingResponseSchema.parse(
      (await post(staff, `/${b.id}/status`, { status: 'NO_SHOW' })).body,
    ).booking;
    expect(fixed.history.map((h) => h.toStatus)).toEqual(['CONFIRMED', 'COMPLETED', 'NO_SHOW']);
    expect(await seats(departureId)).toMatchObject({ seatsTaken: 2 });
    await expectSeatsConsistent(departureId);

    const cancel = await post(staff, `/${b.id}/cancel`, { reason: 'Too late' });
    expect(cancel.status).toBe(409);
    expect(errorOf(cancel).message).toBe('This booking is no-show and cannot be cancelled.');
    expect((await post(staff, `/${b.id}/status`, { status: 'CANCELLED' })).status).toBe(400);
  });

  it('does not mark a cancelled booking', async () => {
    const departureId = await departure(await service(orgA));
    const b = await created(staff, booking(departureId));
    await post(staff, `/${b.id}/cancel`, { reason: 'x' });
    await db.departure.update({
      where: { id: departureId },
      data: { startsAt: new Date(Date.now() - 3600000) },
    });
    const res = await post(staff, `/${b.id}/status`, { status: 'NO_SHOW' });
    expect(res.status).toBe(409);
    expect(errorOf(res).message).toContain('Only confirmed bookings can be marked.');
  });
});

describe('editing bookings', () => {
  const edit = {
    guest: { name: 'Maria Santos', phone: '+63 918 555 0101', email: 'Maria@Example.TEST' },
    sourceNote: 'Hotel Sol',
    notes: 'Vegetarian lunch',
  };

  it('changes the guest and notes only, keeping seats, price, source and history', async () => {
    const departureId = await departure(await feedService(), { capacity: 6 });
    const b = await created(staff, booking(departureId, { adults: 2, source: 'HOTEL' }));
    const res = await patch(staff, `/${b.id}`, edit);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const after = bookingResponseSchema.parse(res.body).booking;
    expect(after.guest).toEqual({
      name: 'Maria Santos',
      phone: '+63 918 555 0101',
      email: 'maria@example.test',
    });
    expect(after.sourceNote).toBe('Hotel Sol');
    expect(after.notes).toBe('Vegetarian lunch');
    expect(after).toMatchObject({
      status: b.status,
      source: 'HOTEL',
      adults: 2,
      seatsHeld: b.seatsHeld,
      price: b.price,
      departure: b.departure,
      reference: b.reference,
    });
    expect(after.history).toHaveLength(1);
    expect(await seats(departureId)).toMatchObject({ seatsTaken: 2 });
    expect(logs()).toContain('"event":"booking.updated"');
    expect(logs()).not.toContain('Maria');

    // The same edit again changes nothing; a null email removes it.
    expect((await patch(staff, `/${b.id}`, edit)).status).toBe(200);
    const cleared = bookingResponseSchema.parse(
      (await patch(staff, `/${b.id}`, { ...edit, guest: { ...edit.guest, email: null } })).body,
    ).booking;
    expect(cleared.guest.email).toBeNull();
  });

  it('edits online bookings and keeps them online', async () => {
    const departureId = await departure(await service(orgA));
    const b = await created(staff, booking(departureId));
    await db.booking.update({ where: { id: b.id }, data: { source: 'ONLINE' } });
    const after = bookingResponseSchema.parse((await patch(owner, `/${b.id}`, edit)).body).booking;
    expect(after.source).toBe('ONLINE');
    expect(after.guest.name).toBe('Maria Santos');
  });

  it('edits completed and no-show bookings but not cancelled or expired ones', async () => {
    const departureId = await departure(await service(orgA));
    const done = await created(staff, booking(departureId));
    await db.booking.update({ where: { id: done.id }, data: { status: 'NO_SHOW' } });
    expect((await patch(staff, `/${done.id}`, edit)).status).toBe(200);

    const cancelled = await created(staff, booking(departureId));
    await post(staff, `/${cancelled.id}/cancel`, { reason: 'Weather' });
    const res = await patch(staff, `/${cancelled.id}`, edit);
    expect(res.status).toBe(409);
    expect(errorOf(res).message).toBe('This booking is cancelled and cannot be edited.');

    const expired = await created(staff, booking(departureId));
    await db.booking.update({ where: { id: expired.id }, data: { status: 'EXPIRED' } });
    expect((await patch(staff, `/${expired.id}`, edit)).status).toBe(409);
    expect(
      bookingResponseSchema.parse((await get(staff, `/${expired.id}`)).body).booking.guest.name,
    ).toBe('Juan Dela Cruz');
  });

  it('validates the request and refuses fields that move seats, money or status', async () => {
    const departureId = await departure(await service(orgA));
    const b = await created(staff, booking(departureId));
    for (const body of [
      { ...edit, adults: 5 },
      { ...edit, status: 'CANCELLED' },
      { ...edit, source: 'ONLINE' },
      { ...edit, guest: { ...edit.guest, phone: '12' } },
      { ...edit, guest: { ...edit.guest, email: 'nope' } },
      { guest: edit.guest },
      {},
    ]) {
      expect((await patch(staff, `/${b.id}`, body)).status, JSON.stringify(body)).toBe(400);
    }
    const unchanged = bookingResponseSchema.parse((await get(staff, `/${b.id}`)).body).booking;
    expect(unchanged.guest.name).toBe('Juan Dela Cruz');
    expect(unchanged.adults).toBe(1);
  });

  it("does not edit another organization's booking, and needs a member and the web origin", async () => {
    const departureB = await departure(await service(orgB), { org: orgB });
    const own = await created(ownerB, booking(departureB), orgB);
    expect((await patch(owner, `/${own.id}`, edit)).status).toBe(404);
    expect((await patch(owner, `/${own.id}`, edit, orgB)).status).toBe(404);
    expect((await patch(outsider, `/${own.id}`, edit, orgB)).status).toBe(404);
    expect((await patch(owner, '/not-a-uuid', edit)).status).toBe(404);
    const noOrigin = await request(app)
      .patch(`${base(orgB)}/${own.id}`)
      .set('cookie', ownerB.cookie)
      .send(edit);
    expect(noOrigin.status).toBe(403);
    expect(
      (
        await request(app)
          .patch(`${base(orgB)}/${own.id}`)
          .set('origin', WEB_ORIGIN)
          .send(edit)
      ).status,
    ).toBe(401);
    expect(
      bookingResponseSchema.parse((await get(ownerB, `/${own.id}`, {}, orgB)).body).booking.guest
        .name,
    ).toBe('Juan Dela Cruz');
  });
});

describe('idempotency', () => {
  it('returns the booking already made when the same request comes again', async () => {
    const departureId = await departure(await service(orgA), { capacity: 5 });
    const body = booking(departureId, { adults: 2 });
    const first = await create(staff, body);
    expect(first.status).toBe(201);
    const again = await create(staff, body);
    expect(again.status).toBe(200);
    expect(bookingResponseSchema.parse(again.body).booking.id).toBe(
      bookingResponseSchema.parse(first.body).booking.id,
    );
    expect(await seats(departureId)).toMatchObject({ seatsTaken: 2 });
    const { idempotencyKey: _unused, ...withoutKey } = body;
    const missing = await create(staff, withoutKey);
    expect(missing.status).toBe(400);
    expect(errorOf(missing).message).toBe('Send a new UUID as the idempotency key.');
  });

  it('books once when the same request arrives several times at once', async () => {
    const departureId = await departure(await service(orgA), { capacity: 5 });
    const body = booking(departureId, { adults: 2 });
    const results = await Promise.all(Array.from({ length: 6 }, () => create(staff, body)));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 200)).toHaveLength(5);
    const ids = new Set(results.map((r) => bookingResponseSchema.parse(r.body).booking.id));
    expect(ids.size).toBe(1);
    expect(await seats(departureId)).toMatchObject({ seatsTaken: 2 });
    await expectSeatsConsistent(departureId);
  });

  it('returns the booking, not "full", when a request that took the last seats comes again', async () => {
    const departureId = await departure(await service(orgA), { capacity: 2 });
    const body = booking(departureId, { adults: 2 });
    expect((await create(staff, body)).status).toBe(201);
    expect((await create(staff, body)).status).toBe(200);
    const raced = booking(await departure(await service(orgA), { capacity: 2 }), { adults: 2 });
    const both = await Promise.all([create(staff, raced), create(staff, raced)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 201]);
  });

  it('refuses a key reused for a different booking instead of returning the first one', async () => {
    const departureId = await departure(await service(orgA), { capacity: 9 });
    const body = booking(departureId, {
      adults: 2,
      guest: { name: 'Ana Cruz', phone: '0917 000 0001', email: 'ana@example.test' },
      priceOverride: { amount: 200000, reason: 'Agent net rate' },
    });
    expect((await create(staff, body)).status).toBe(201);
    expect((await create(staff, body)).status).toBe(200);
    const changes: object[] = [
      { departureId: await departure(await service(orgA), { capacity: 9 }) },
      { adults: 3 },
      { children: 1 },
      { infants: 1 },
      { isPrivate: true },
      { source: 'PHONE' },
      { sourceNote: 'Lagoon Hotel' },
      { notes: 'Vegetarian' },
      { guest: { ...body.guest, name: 'Ben Reyes' } },
      { guest: { ...body.guest, phone: '0917 000 0002' } },
      { guest: { name: body.guest.name, phone: body.guest.phone } },
      { priceOverride: { amount: 150000, reason: 'Agent net rate' } },
      { priceOverride: { amount: 200000, reason: 'Promo' } },
      { priceOverride: undefined },
    ];
    for (const change of changes) {
      const res = await create(staff, { ...body, ...change });
      expect(res.status, JSON.stringify(change)).toBe(409);
      expect(errorOf(res).message).toBe(
        'This idempotency key was already used for another booking.',
      );
    }
    expect(await seats(departureId)).toMatchObject({ seatsTaken: 2 });
  });

  it('keeps keys per organization', async () => {
    const key = randomUUID();
    await created(staff, booking(await departure(await service(orgA)), { idempotencyKey: key }));
    const departureB = await departure(await service(orgB), { org: orgB });
    const res = await create(ownerB, booking(departureB, { idempotencyKey: key }), orgB);
    expect(res.status).toBe(201);
  });
});

describe('concurrency', () => {
  it('sells the last seats exactly once to 20 simultaneous requests', async () => {
    const departureId = await departure(await service(orgA), { capacity: 7 });
    const results = await Promise.all(
      Array.from({ length: 20 }, () => create(staff, booking(departureId))),
    );
    const statuses = results.map((r) => r.status).sort();
    expect(statuses.filter((s) => s === 201)).toHaveLength(7);
    expect(statuses.filter((s) => s === 409)).toHaveLength(13);
    expect(await seats(departureId)).toMatchObject({ seatsTaken: 7 });
    expect(await expectSeatsConsistent(departureId)).toBe(7);
  });

  it('lets either a private booking or shared ones win, never both', async () => {
    for (let round = 0; round < 3; round++) {
      const departureId = await departure(await service(orgA), { capacity: 6 });
      const results = await Promise.all([
        create(staff, booking(departureId, { isPrivate: true })),
        ...Array.from({ length: 5 }, () => create(staff, booking(departureId))),
      ]);
      const privateWon = results[0]?.status === 201;
      const sharedWon = results.slice(1).filter((r) => r.status === 201).length;
      // Six seats: if the private booking lost, every shared booking fits.
      expect(sharedWon).toBe(privateWon ? 0 : 5);
      const state = await seats(departureId);
      expect(state).toMatchObject(
        privateWon
          ? { seatsTaken: 6, isPrivate: true }
          : { seatsTaken: sharedWon, isPrivate: false },
      );
      await expectSeatsConsistent(departureId);
    }
  });

  it('keeps seats consistent when cancelling and booking at the same time', async () => {
    const departureId = await departure(await service(orgA), { capacity: 5 });
    const existing = await Promise.all(
      Array.from({ length: 5 }, () => created(staff, booking(departureId))),
    );
    const results = await Promise.all([
      ...existing.slice(0, 3).map((b) => post(staff, `/${b.id}/cancel`, { reason: 'Weather' })),
      ...Array.from({ length: 6 }, () => create(staff, booking(departureId))),
    ]);
    expect(results.slice(0, 3).every((r) => r.status === 200)).toBe(true);
    const taken = await expectSeatsConsistent(departureId);
    expect(taken).toBeLessThanOrEqual(5);
    expect(taken).toBe(2 + results.slice(3).filter((r) => r.status === 201).length);
  });

  it('never lets a capacity cut and new bookings overfill a departure', async () => {
    for (let round = 0; round < 3; round++) {
      const departureId = await departure(await service(orgA), { capacity: 10 });
      await created(staff, booking(departureId, { adults: 4 }));
      const [cut, ...bookings] = await Promise.all([
        request(app)
          .patch(`/api/v1/organizations/${orgA}/departures/${departureId}`)
          .set('origin', WEB_ORIGIN)
          .set('cookie', owner.cookie)
          .send({ capacity: 6 }),
        ...Array.from({ length: 4 }, () => create(staff, booking(departureId))),
      ]);
      const state = await seats(departureId);
      expect(state.seatsTaken).toBeLessThanOrEqual(state.capacity);
      expect(state.capacity).toBe(cut?.status === 200 ? 6 : 10);
      expect(await expectSeatsConsistent(departureId)).toBe(
        4 + bookings.filter((r) => r.status === 201).length,
      );
    }
  });

  it('gives seats back once when the same booking is cancelled twice at once', async () => {
    const departureId = await departure(await service(orgA), { capacity: 5 });
    await created(staff, booking(departureId, { adults: 2 }));
    const b = await created(staff, booking(departureId, { adults: 3 }));
    const results = await Promise.all(
      Array.from({ length: 5 }, () => post(staff, `/${b.id}/cancel`, { reason: 'Double click' })),
    );
    expect(results.every((r) => r.status === 200)).toBe(true);
    expect(await seats(departureId)).toMatchObject({ seatsTaken: 2 });
    const detail = bookingResponseSchema.parse((await get(staff, `/${b.id}`)).body).booking;
    expect(detail.history.filter((h) => h.toStatus === 'CANCELLED')).toHaveLength(1);
    await expectSeatsConsistent(departureId);
  });
});
