import { randomUUID } from 'node:crypto';
import { createCredentialUser } from '@agova/auth';
import { BOOKINGS_LIST_MAX, errorResponseSchema } from '@agova/validation';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fromLocal } from '../../src/departures/local-time';
import { createOrganization } from '../../src/organizations/service';
import { buildTestApp, nextClientIp, WEB_ORIGIN } from '../helpers';
import { integrationDb } from './db';

// Bookings and guest-list CSV downloads (owner decision, 2026-12-20) against real PostgreSQL.
//   Org A (Asia/Manila, PHP): owner, admin, staff. One departure with four bookings.
//   Org B: ownerB, a booking on the same date that must never show in A's files.
//   Org C: ownerC, more bookings than one file may hold.
const db = integrationDb();
const { app, auth } = buildTestApp({ db });
const tag = randomUUID();
const password = `Pw-${randomUUID()}`;
const userEmails: string[] = [];
const orgIds: string[] = [];
const TZ = 'Asia/Manila';
const DATE = '2030-06-16';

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

/** RFC 4180 fields, quotes and line breaks inside them included. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\r' && text[i + 1] === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      i++;
    } else field += c;
  }
  return rows;
}

/** The rows as objects keyed by the header, after checking the byte-order mark. */
function records(text: string): Record<string, string>[] {
  expect(text.startsWith('\uFEFF')).toBe(true);
  const [header, ...rows] = parseCsv(text.slice(1));
  return rows.map((r) => Object.fromEntries((header ?? []).map((h, i) => [h, r[i] ?? ''])));
}

let owner: Person, admin: Person, staff: Person, ownerB: Person, ownerC: Person, outsider: Person;
let orgA: string, orgB: string, orgC: string;
let departureA: string, departureB: string, serviceB: string;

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

async function departure(org: string, serviceId: string): Promise<string> {
  const row = await db.departure.create({
    data: {
      organizationId: org,
      serviceId,
      startsAt: fromLocal(DATE, '08:00', TZ),
      capacity: 20,
      seatsTaken: 6,
    },
  });
  return row.id;
}

function bookingData(
  org: string,
  departureId: string,
  status: 'PENDING' | 'CONFIRMED' | 'CANCELLED' | 'COMPLETED',
  extra: {
    guestName?: string;
    guestPhone?: string;
    guestEmail?: string | null;
    notes?: string;
    reference?: string;
  } = {},
) {
  return {
    organizationId: org,
    departureId,
    idempotencyKey: randomUUID(),
    reference: extra.reference ?? reference(),
    status,
    // A pending booking is held until a time (booking_hold_check).
    holdExpiresAt: status === 'PENDING' ? new Date(Date.now() + 3_600_000) : null,
    adults: 2,
    children: 1,
    seatsHeld: 3,
    source: 'WALK_IN' as const,
    guestName: extra.guestName ?? 'Guest',
    guestPhone: extra.guestPhone ?? '09171234567',
    guestEmail: extra.guestEmail === undefined ? 'guest@example.test' : extra.guestEmail,
    notes: extra.notes ?? '',
    currency: 'PHP',
    priceLines: [],
    serviceName: 'Tour as sold',
    listPriceAmount: 300000,
    priceAmount: 300000,
    includedFeesAmount: 0,
    payOnDayAmount: 0,
    totalAmount: 300000,
    depositAmount: 100000,
  };
}

let paidRef: string;

beforeAll(async () => {
  [owner, admin, staff, ownerB, ownerC, outsider] = (await Promise.all(
    ['owner', 'admin', 'staff', 'ownerb', 'ownerc', 'outsider'].map(person),
  )) as [Person, Person, Person, Person, Person, Person];
  const org = (name: string, ownerUserId: string) =>
    createOrganization(db, { name: `${name} ${tag}`, timezone: TZ, ownerUserId });
  [orgA, orgB, orgC] = (
    await Promise.all([org('A', owner.id), org('B', ownerB.id), org('C', ownerC.id)])
  ).map((o) => o.id) as [string, string, string];
  orgIds.push(orgA, orgB, orgC);
  await db.membership.createMany({
    data: [
      { organizationId: orgA, userId: admin.id, role: 'ADMIN' },
      { organizationId: orgA, userId: staff.id, role: 'STAFF' },
    ],
  });

  departureA = await departure(orgA, await service(orgA, `Island tour ${tag}`));
  paidRef = reference();
  const paid = await db.booking.create({
    data: bookingData(orgA, departureA, 'CONFIRMED', {
      reference: paidRef,
      // A formula a guest could type, a phone number with a plus, and notes that need quoting.
      guestName: '=HYPERLINK("https://example.test","Click")',
      guestPhone: '+63 917 123 4567',
      guestEmail: null,
      notes: 'Vegetarian, "no shrimp"\nPick up at the pier',
    }),
  });
  await db.payment.create({
    data: {
      organizationId: orgA,
      bookingId: paid.id,
      idempotencyKey: randomUUID(),
      kind: 'PAYMENT',
      status: 'SUCCEEDED',
      method: 'CASH',
      amount: 120050,
      currency: 'PHP',
      receivedAt: new Date(),
    },
  });
  await db.booking.createMany({
    data: [
      bookingData(orgA, departureA, 'PENDING', { guestName: 'Maria Peñafrancia' }),
      bookingData(orgA, departureA, 'COMPLETED', { guestName: 'Came along' }),
      bookingData(orgA, departureA, 'CANCELLED', { guestName: 'Cancelled guest' }),
    ],
  });

  serviceB = await service(orgB, `Other tour ${tag}`);
  departureB = await departure(orgB, serviceB);
  await db.booking.create({
    data: bookingData(orgB, departureB, 'CONFIRMED', { guestName: 'Org B guest' }),
  });

  const departureC = await departure(orgC, await service(orgC, `Busy tour ${tag}`));
  await db.booking.createMany({
    data: Array.from({ length: BOOKINGS_LIST_MAX + 1 }, () =>
      bookingData(orgC, departureC, 'CONFIRMED'),
    ),
  });
});

afterAll(async () => {
  await db.payment.deleteMany({ where: { organizationId: { in: orgIds } } });
  await db.booking.deleteMany({ where: { organizationId: { in: orgIds } } });
  await db.organization.deleteMany({ where: { id: { in: orgIds } } });
  await db.user.deleteMany({ where: { email: { in: userEmails } } });
  await db.$disconnect();
});

const exportBookings = (who: Person | null, org = orgA, query: Record<string, string> = {}) => {
  const req = request(app)
    .get(`/api/v1/organizations/${org}/bookings/export`)
    .query({ from: DATE, to: DATE, ...query });
  return who ? req.set('cookie', who.cookie) : req;
};
const exportGuests = (who: Person | null, org = orgA, departureId = departureA) => {
  const req = request(app).get(`/api/v1/organizations/${org}/departures/${departureId}/guests`);
  return who ? req.set('cookie', who.cookie) : req;
};

describe('bookings CSV', () => {
  it('downloads every matching booking with its money, never cached', async () => {
    const res = await exportBookings(owner);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(res.headers['content-disposition']).toBe(
      `attachment; filename="bookings-${DATE}-to-${DATE}.csv"`,
    );
    expect(res.headers['cache-control']).toBe('no-store');
    const rows = records(res.text);
    expect(rows.map((r) => r['Status']).sort()).toEqual([
      'Cancelled',
      'Completed',
      'Confirmed',
      'Pending',
    ]);
    const paid = rows.find((r) => r['Reference'] === paidRef);
    expect(paid).toMatchObject({
      Trip: `Island tour ${tag}`,
      Date: DATE,
      Time: '08:00',
      Phone: '="+63 917 123 4567"',
      Email: '',
      Adults: '2',
      Children: '1',
      Infants: '0',
      Seats: '3',
      Private: 'No',
      Source: 'Walk-in',
      Notes: 'Vegetarian, "no shrimp"\nPick up at the pier',
      Currency: 'PHP',
      Total: '3000.00',
      Deposit: '1000.00',
      Paid: '1200.50',
      Refunded: '0.00',
      Balance: '1799.50',
      Payment: 'Partly paid',
    });
    // A spreadsheet shows the formula as text instead of running it.
    expect(paid?.['Guest']).toBe(`'=HYPERLINK("https://example.test","Click")`);
    expect(paid?.['Booked at']).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    expect(rows.some((r) => r['Guest'] === 'Maria Peñafrancia')).toBe(true);
    expect(rows.some((r) => r['Guest'] === 'Org B guest')).toBe(false);
  });

  it('follows the list’s filters', async () => {
    const res = await exportBookings(owner, orgA, { status: 'CANCELLED' });
    expect(res.status).toBe(200);
    expect(records(res.text).map((r) => r['Guest'])).toEqual(['Cancelled guest']);
    const search = await exportBookings(owner, orgA, { q: 'peñafrancia' });
    expect(records(search.text).map((r) => r['Guest'])).toEqual(['Maria Peñafrancia']);
  });

  it('finds nothing for another organization’s trip or departure', async () => {
    const queries: Record<string, string>[] = [
      { serviceId: serviceB },
      { departureId: departureB },
    ];
    for (const query of queries) {
      const res = await exportBookings(owner, orgA, query);
      expect(res.status).toBe(200);
      expect(records(res.text)).toEqual([]);
    }
  });

  it('refuses a range with more bookings than one file holds, instead of cutting it short', async () => {
    const res = await exportBookings(ownerC, orgC);
    expect(res.status).toBe(400);
    expect(errorResponseSchema.parse(res.body).error.message).toContain('Choose fewer dates');
  });

  it('refuses a bad range', async () => {
    const res = await exportBookings(owner, orgA, { to: '2030-06-01' });
    expect(res.status).toBe(400);
    expect(errorResponseSchema.parse(res.body).error.code).toBe('BAD_REQUEST');
  });
});

describe('guest list CSV', () => {
  it('lists the departure’s guests, without cancelled bookings, with what is left to collect', async () => {
    const res = await exportGuests(owner);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(res.headers['content-disposition']).toBe(
      `attachment; filename="guests-${DATE}-0800.csv"`,
    );
    expect(res.headers['cache-control']).toBe('no-store');
    const rows = records(res.text);
    expect(rows.map((r) => r['Guest']).sort()).toEqual(
      [`'=HYPERLINK("https://example.test","Click")`, 'Came along', 'Maria Peñafrancia'].sort(),
    );
    expect(rows.find((r) => r['Reference'] === paidRef)?.['To collect']).toBe('1799.50');
    expect(Object.keys(rows[0] ?? {})).not.toContain('Paid');
  });

  it('answers 404 for another organization’s departure', async () => {
    const res = await exportGuests(owner, orgA, departureB);
    expect(res.status).toBe(404);
    errorResponseSchema.parse(res.body);
  });
});

describe('who may download', () => {
  it('lets owners and admins download both files', async () => {
    for (const who of [owner, admin]) {
      expect((await exportBookings(who)).status).toBe(200);
      expect((await exportGuests(who)).status).toBe(200);
    }
  });

  it('refuses staff with 403, though they see bookings on screen', async () => {
    for (const res of [await exportBookings(staff), await exportGuests(staff)]) {
      expect(res.status).toBe(403);
      expect(errorResponseSchema.parse(res.body).error.code).toBe('FORBIDDEN');
    }
    expect(
      (
        await request(app)
          .get(`/api/v1/organizations/${orgA}/bookings`)
          .query({ from: DATE, to: DATE })
          .set('cookie', staff.cookie)
      ).status,
    ).toBe(200);
  });

  it('answers 404 to non-members and to another organization’s owner', async () => {
    for (const who of [outsider, ownerB]) {
      expect((await exportBookings(who)).status).toBe(404);
      expect((await exportGuests(who)).status).toBe(404);
    }
  });

  it('answers 401 without a session', async () => {
    expect((await exportBookings(null)).status).toBe(401);
    expect((await exportGuests(null)).status).toBe(401);
  });
});
