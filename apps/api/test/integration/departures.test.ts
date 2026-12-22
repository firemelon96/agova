import { randomUUID } from 'node:crypto';
import { createCredentialUser } from '@agova/auth';
import {
  createDeparturesRequestSchema,
  createDeparturesResponseSchema,
  departureResponseSchema,
  departuresResponseSchema,
  errorResponseSchema,
  UPCOMING_DEPARTURES_PER_SERVICE_MAX,
} from '@agova/validation';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { scheduleDepartures, TOURS_OPEN_MESSAGE } from '../../src/departures/departures';
import { fromLocal, toLocal, weekdayOf } from '../../src/departures/local-time';
import { DomainError } from '../../src/http';
import { createOrganization } from '../../src/organizations/service';
import { buildTestApp, nextClientIp, WEB_ORIGIN } from '../helpers';
import { integrationDb } from './db';

// Departures (ADR-0004, booking slice 1, part 3) against real PostgreSQL.
//   Org A (Asia/Manila): owner, staff.   Org B: ownerB.   Org NY (America/New_York): ownerNy.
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

let owner: Person, staff: Person, ownerB: Person, ownerNy: Person, outsider: Person;
let orgA: string, orgB: string, orgNy: string;

async function service(org: string, extra: object = {}): Promise<string> {
  const row = await db.service.create({
    data: {
      organizationId: org,
      name: `Tour ${randomUUID().slice(0, 8)}`,
      durationMinutes: 480,
      defaultCapacity: 20,
      adultPrice: 140000,
      ...extra,
    },
  });
  return row.id;
}

beforeAll(async () => {
  [owner, staff, ownerB, ownerNy, outsider] = (await Promise.all(
    ['owner', 'staff', 'ownerb', 'ownerny', 'outsider'].map(person),
  )) as [Person, Person, Person, Person, Person];
  const make = async (name: string, timezone: string, who: Person) =>
    (await createOrganization(db, { name: `${name} ${tag}`, timezone, ownerUserId: who.id })).id;
  orgA = await make('A', 'Asia/Manila', owner);
  orgB = await make('B', 'UTC', ownerB);
  orgNy = await make('NY', 'America/New_York', ownerNy);
  orgIds.push(orgA, orgB, orgNy);
  await db.membership.create({ data: { organizationId: orgA, userId: staff.id, role: 'STAFF' } });
});

afterAll(async () => {
  await db.organization.deleteMany({ where: { id: { in: orgIds } } });
  await db.user.deleteMany({ where: { email: { in: userEmails } } });
  await db.$disconnect();
});

const base = (org: string) => `/api/v1/organizations/${org}/departures`;

function create(who: Person, body: object, org = orgA) {
  return request(app)
    .post(base(org))
    .set('origin', WEB_ORIGIN)
    .set('cookie', who.cookie)
    .send(body);
}
const ERROR_STATUS: Record<string, number> = { BAD_REQUEST: 400, NOT_FOUND: 404, CONFLICT: 409 };

/**
 * The API refuses to schedule tours (ADR-0015 decision 6); scheduling is kept for transfers. Its
 * rules are tested on scheduleDepartures directly, answered as the route would answer.
 */
async function schedule(body: object, org = orgA): Promise<{ status: number; body: unknown }> {
  const parsed = createDeparturesRequestSchema.safeParse(body);
  const error = (code: string, message: string) => ({
    status: ERROR_STATUS[code] ?? 500,
    body: { error: { code, message } },
  });
  if (!parsed.success) return error('BAD_REQUEST', parsed.error.issues[0]?.message ?? '');
  const timezone = org === orgA ? 'Asia/Manila' : org === orgB ? 'UTC' : 'America/New_York';
  try {
    return { status: 201, body: await scheduleDepartures(db, { id: org, timezone }, parsed.data) };
  } catch (err) {
    if (err instanceof DomainError) return error(err.code, err.message);
    throw err;
  }
}
function list(who: Person, query: Record<string, string>, org = orgA) {
  return request(app).get(base(org)).query(query).set('cookie', who.cookie);
}
function write(
  method: 'patch' | 'post' | 'delete',
  who: Person,
  path: string,
  body: object = {},
  org = orgA,
) {
  return request(app)
    [method](`${base(org)}${path}`)
    .set('origin', WEB_ORIGIN)
    .set('cookie', who.cookie)
    .send(body);
}
async function createOne(serviceId: string, date = '2027-03-01', time = '08:00') {
  const res = await schedule({ serviceId, startDate: date, times: [time] });
  expect(res.status).toBe(201);
  const departure = createDeparturesResponseSchema.parse(res.body).departures[0];
  if (!departure?.id) throw new Error('No departure created');
  return { ...departure, id: departure.id };
}
function errorOf(res: { body: unknown }) {
  return errorResponseSchema.parse(res.body).error;
}

describe('creating departures', () => {
  it('creates one departure at a Manila wall-clock time, stored in UTC', async () => {
    const serviceId = await service(orgA);
    const res = await schedule({ serviceId, startDate: '2027-03-01', times: ['08:00'] });
    expect(res.status).toBe(201);
    const body = createDeparturesResponseSchema.parse(res.body);
    expect(body).toMatchObject({ skippedExisting: 0, skippedPast: 0 });
    expect(body.departures).toHaveLength(1);
    expect(body.departures[0]).toMatchObject({
      serviceId,
      startsAt: '2027-03-01T00:00:00.000Z',
      localDate: '2027-03-01',
      localTime: '08:00',
      capacity: 20,
      seatsTaken: 0,
      seatsLeft: 20,
      isPrivate: false,
      status: 'SCHEDULED',
    });
  });

  it('creates a schedule of weekdays and times, earliest first, with a capacity override', async () => {
    const serviceId = await service(orgA);
    const res = await schedule({
      serviceId,
      startDate: '2027-03-01',
      endDate: '2027-03-14',
      weekdays: [7, 6, 6],
      times: ['13:30', '08:00'],
      capacity: 12,
    });
    expect(res.status).toBe(201);
    const { departures } = createDeparturesResponseSchema.parse(res.body);
    // Weekends of 1–14 March 2027: 6, 7, 13, 14 March; two times each.
    expect(departures.map((d) => `${d.localDate} ${d.localTime}`)).toEqual([
      '2027-03-06 08:00',
      '2027-03-06 13:30',
      '2027-03-07 08:00',
      '2027-03-07 13:30',
      '2027-03-13 08:00',
      '2027-03-13 13:30',
      '2027-03-14 08:00',
      '2027-03-14 13:30',
    ]);
    expect(departures.every((d) => d.capacity === 12)).toBe(true);

    const again = createDeparturesResponseSchema.parse(
      (
        await schedule({
          serviceId,
          startDate: '2027-03-01',
          endDate: '2027-03-14',
          weekdays: [6, 7],
          times: ['08:00', '13:30', '17:00'],
        })
      ).body,
    );
    expect(again.departures.map((d) => d.localTime)).toEqual(['17:00', '17:00', '17:00', '17:00']);
    expect(again.skippedExisting).toBe(8);
  });

  it('skips starts that have passed', async () => {
    const serviceId = await service(orgA);
    const res = await schedule({ serviceId, startDate: '2020-01-01', times: ['08:00'] });
    expect(res.status).toBe(201);
    expect(createDeparturesResponseSchema.parse(res.body)).toEqual({
      departures: [],
      skippedExisting: 0,
      skippedPast: 1,
    });
  });

  it('never creates the same start twice, even under simultaneous requests', async () => {
    const serviceId = await service(orgA);
    const body = {
      serviceId,
      startDate: '2027-04-01',
      endDate: '2027-04-07',
      times: ['08:00', '10:00'],
    };
    const results = await Promise.all([1, 2, 3].map(() => schedule(body)));
    expect(results.map((r) => r.status)).toEqual([201, 201, 201]);
    const created = results.reduce(
      (sum, r) => sum + createDeparturesResponseSchema.parse(r.body).departures.length,
      0,
    );
    expect(created).toBe(14);
    expect(await db.departure.count({ where: { serviceId } })).toBe(14);
  });

  it.each([
    [{ endDate: '2027-02-28' }, 'on or after'],
    [{ endDate: '2027-06-02' }, 'at most 92 days'],
    [{ times: ['24:00'] }, '24-hour time'],
    [{ times: [] }, 'at least one start time'],
    [{ startDate: '2027-02-30' }, 'does not exist'],
    [{ weekdays: [0] }, ''],
    [{ capacity: 501 }, 'at most 500'],
    [
      { endDate: '2027-05-31', times: ['06:00', '07:00', '08:00', '09:00', '10:00', '11:00'] },
      'at most 500',
    ],
  ])('refuses an invalid schedule %#', async (change, message) => {
    const serviceId = await service(orgA);
    const res = await schedule({
      serviceId,
      startDate: '2027-03-01',
      times: ['08:00'],
      ...change,
    });
    expect(res.status).toBe(400);
    expect(errorOf(res).message).toContain(message);
    expect(await db.departure.count({ where: { serviceId } })).toBe(0);
  });

  it('refuses schedules more than two years ahead', async () => {
    const serviceId = await service(orgA);
    const year = new Date().getUTCFullYear() + 3;
    const res = await schedule({ serviceId, startDate: `${year}-01-01`, times: ['08:00'] });
    expect(res.status).toBe(400);
    expect(errorOf(res).message).toContain('at most 2 years ahead');
    expect(await db.departure.count({ where: { serviceId } })).toBe(0);
  });

  it('refuses a local time the clocks skip', async () => {
    const serviceId = await service(orgNy);
    // New York moves from 02:00 to 03:00 on 14 March 2027.
    const res = await schedule(
      { serviceId, startDate: '2027-03-13', endDate: '2027-03-15', times: ['02:30'] },
      orgNy,
    );
    expect(res.status).toBe(400);
    expect(errorOf(res).message).toContain('2027-03-14 02:30 does not exist');
    expect(await db.departure.count({ where: { serviceId } })).toBe(0);
  });

  it('is refused for tours through the API (ADR-0015), for staff and other organizations too', async () => {
    const serviceId = await service(orgA);
    const body = { serviceId, startDate: '2027-03-01', times: ['08:00'] };
    const res = await create(owner, body);
    expect(res.status).toBe(400);
    expect(errorOf(res).message).toBe(TOURS_OPEN_MESSAGE);
    expect(await db.departure.count({ where: { serviceId } })).toBe(0);
  });

  it('refuses archived services, staff, and other organizations', async () => {
    const archived = await service(orgA, { status: 'ARCHIVED' });
    const res = await schedule({
      serviceId: archived,
      startDate: '2027-03-01',
      times: ['08:00'],
    });
    expect(res.status).toBe(409);
    expect(errorOf(res).message).toContain('archived');

    const serviceId = await service(orgA);
    const body = { serviceId, startDate: '2027-03-01', times: ['08:00'] };
    expect((await create(staff, body)).status).toBe(403);
    expect((await create(outsider, body)).status).toBe(404);
    // Org A's service through org B's path: not found, nothing created.
    const viaB = await create(ownerB, body, orgB);
    expect(viaB.status).toBe(404);
    expect(errorOf(viaB).message).toBe('Service not found');
    expect(await db.departure.count({ where: { serviceId } })).toBe(0);
  });

  it(`stops at ${UPCOMING_DEPARTURES_PER_SERVICE_MAX} upcoming departures per service`, async () => {
    const serviceId = await service(orgA);
    const start = Date.parse('2028-01-01T00:00:00Z');
    await db.departure.createMany({
      data: Array.from({ length: UPCOMING_DEPARTURES_PER_SERVICE_MAX - 1 }, (_, i) => ({
        organizationId: orgA,
        serviceId,
        startsAt: new Date(start + i * 3600000),
        capacity: 10,
      })),
    });
    const res = await schedule({
      serviceId,
      startDate: '2027-03-01',
      times: ['08:00', '09:00'],
    });
    expect(res.status).toBe(409);
    expect(errorOf(res).message).toContain(`It has ${UPCOMING_DEPARTURES_PER_SERVICE_MAX - 1}`);
    expect((await schedule({ serviceId, startDate: '2027-03-01', times: ['08:00'] })).status).toBe(
      201,
    );
  });
});

describe('listing departures', () => {
  it('lists by local date in the organization timezone, for every member', async () => {
    const serviceId = await service(orgA);
    // 00:30 on 2 March in Manila is 16:30 on 1 March in UTC.
    await createOne(serviceId, '2027-03-02', '00:30');
    await createOne(serviceId, '2027-03-01', '23:30');
    for (const who of [owner, staff]) {
      const march1 = departuresResponseSchema.parse(
        (await list(who, { from: '2027-03-01', to: '2027-03-01', serviceId })).body,
      );
      expect(march1.departures.map((d) => d.localTime)).toEqual(['23:30']);
      expect(march1.truncated).toBe(false);
    }
    const both = departuresResponseSchema.parse(
      (await list(owner, { from: '2027-03-01', to: '2027-03-02', serviceId })).body,
    );
    expect(both.departures.map((d) => `${d.localDate} ${d.localTime}`)).toEqual([
      '2027-03-01 23:30',
      '2027-03-02 00:30',
    ]);
    expect(both.departures[0]?.serviceName).toMatch(/^Tour /);
  });

  it('filters by status and never shows another organization’s departures', async () => {
    const serviceId = await service(orgA);
    const kept = await createOne(serviceId, '2027-05-01');
    const cancelled = await createOne(serviceId, '2027-05-02');
    await write('post', owner, `/${cancelled.id}/cancel`);
    const scheduled = departuresResponseSchema.parse(
      (await list(owner, { from: '2027-05-01', to: '2027-05-02', serviceId, status: 'SCHEDULED' }))
        .body,
    );
    expect(scheduled.departures.map((d) => d.id)).toEqual([kept.id]);

    const fromB = departuresResponseSchema.parse(
      (await list(ownerB, { from: '2027-05-01', to: '2027-05-02', serviceId }, orgB)).body,
    );
    expect(fromB.departures).toEqual([]);
    expect((await list(outsider, { from: '2027-05-01', to: '2027-05-02' })).status).toBe(404);
  });

  it.each([
    [{ to: '2027-03-01' }, ''],
    [{ from: '2027-03-01', to: '2027-06-02' }, 'at most 92 days'],
    [{ from: '2027-03-02', to: '2027-03-01' }, 'on or after'],
    [{ from: 'yesterday', to: '2027-03-01' }, 'date such as'],
  ])('refuses an invalid range %#', async (query, message) => {
    const res = await list(owner, query);
    expect(res.status).toBe(400);
    expect(errorOf(res).message).toContain(message);
  });
});

describe('changing a departure', () => {
  it('changes the seats, never below those taken', async () => {
    const departure = await createOne(await service(orgA));
    const res = await write('patch', owner, `/${departure.id}`, { capacity: 30 });
    expect(res.status).toBe(200);
    expect(departureResponseSchema.parse(res.body).departure).toMatchObject({
      capacity: 30,
      seatsLeft: 30,
    });

    await db.departure.update({ where: { id: departure.id }, data: { seatsTaken: 8 } });
    const tooFew = await write('patch', owner, `/${departure.id}`, { capacity: 7 });
    expect(tooFew.status).toBe(409);
    expect(errorOf(tooFew).message).toContain('8 seats are booked');
    const exact = await write('patch', owner, `/${departure.id}`, { capacity: 8 });
    expect(departureResponseSchema.parse(exact.body).departure.seatsLeft).toBe(0);
  });

  it('refuses private, cancelled and past departures, staff and other organizations', async () => {
    const serviceId = await service(orgA);
    const priv = await createOne(serviceId, '2027-06-01');
    await db.departure.update({
      where: { id: priv.id },
      data: { seatsTaken: 20, isPrivate: true },
    });
    expect(errorOf(await write('patch', owner, `/${priv.id}`, { capacity: 25 })).message).toContain(
      'private',
    );

    const cancelled = await createOne(serviceId, '2027-06-02');
    await write('post', owner, `/${cancelled.id}/cancel`);
    expect(
      errorOf(await write('patch', owner, `/${cancelled.id}`, { capacity: 25 })).message,
    ).toContain('cancelled');

    const past = await db.departure.create({
      data: {
        organizationId: orgA,
        serviceId,
        startsAt: new Date('2020-01-01T00:00:00Z'),
        capacity: 5,
      },
    });
    expect(errorOf(await write('patch', owner, `/${past.id}`, { capacity: 6 })).message).toContain(
      'started',
    );

    const open = await createOne(serviceId, '2027-06-03');
    expect((await write('patch', staff, `/${open.id}`, { capacity: 5 })).status).toBe(403);
    expect((await write('patch', ownerB, `/${open.id}`, { capacity: 5 }, orgB)).status).toBe(404);
    expect((await write('patch', owner, '/not-a-uuid', { capacity: 5 })).status).toBe(404);
    expect((await write('patch', owner, `/${open.id}`, { capacity: 0 })).status).toBe(400);
    expect((await db.departure.findUniqueOrThrow({ where: { id: open.id } })).capacity).toBe(20);
  });
});

describe('cancelling and deleting', () => {
  it('cancels an empty departure once, and frees its start for a new one', async () => {
    const serviceId = await service(orgA);
    const departure = await createOne(serviceId, '2027-07-01');
    const res = await write('post', owner, `/${departure.id}/cancel`);
    expect(departureResponseSchema.parse(res.body).departure.status).toBe('CANCELLED');
    expect((await write('post', owner, `/${departure.id}/cancel`)).status).toBe(200);
    const again = await createOne(serviceId, '2027-07-01');
    expect(again.id).not.toBe(departure.id);
  });

  it('refuses to cancel or delete a departure with seats taken', async () => {
    const departure = await createOne(await service(orgA), '2027-07-02');
    await db.departure.update({ where: { id: departure.id }, data: { seatsTaken: 1 } });
    const cancel = await write('post', owner, `/${departure.id}/cancel`);
    expect(cancel.status).toBe(409);
    expect(errorOf(cancel).message).toContain('Cancel them first');
    expect((await write('delete', owner, `/${departure.id}`)).status).toBe(409);
    expect((await db.departure.findUniqueOrThrow({ where: { id: departure.id } })).status).toBe(
      'SCHEDULED',
    );
  });

  it('deletes an empty departure; staff and other organizations cannot', async () => {
    const departure = await createOne(await service(orgA), '2027-07-03');
    expect((await write('delete', staff, `/${departure.id}`)).status).toBe(403);
    expect((await write('post', staff, `/${departure.id}/cancel`)).status).toBe(403);
    expect((await write('delete', ownerB, `/${departure.id}`, {}, orgB)).status).toBe(404);
    expect((await write('post', ownerB, `/${departure.id}/cancel`, {}, orgB)).status).toBe(404);
    expect((await write('delete', owner, `/${departure.id}`)).status).toBe(204);
    expect(await db.departure.count({ where: { id: departure.id } })).toBe(0);
    expect((await write('delete', owner, `/${departure.id}`)).status).toBe(404);
  });
});

describe('past departures', () => {
  it('keeps them: no delete, even when empty', async () => {
    const serviceId = await service(orgA);
    const past = await db.departure.create({
      data: {
        organizationId: orgA,
        serviceId,
        startsAt: new Date('2020-01-01T00:00:00Z'),
        capacity: 5,
      },
    });
    const res = await write('delete', owner, `/${past.id}`);
    expect(res.status).toBe(409);
    expect(errorOf(res).message).toContain('kept as a record');
    expect(await db.departure.count({ where: { id: past.id } })).toBe(1);
  });
});

describe('database rules', () => {
  it('never lets seats taken exceed the capacity, or a private departure have free seats', async () => {
    const departure = await createOne(await service(orgA), '2027-08-01');
    await expect(
      db.departure.update({ where: { id: departure.id }, data: { seatsTaken: 21 } }),
    ).rejects.toThrow();
    await expect(
      db.departure.update({ where: { id: departure.id }, data: { seatsTaken: -1 } }),
    ).rejects.toThrow();
    await expect(
      db.departure.update({
        where: { id: departure.id },
        data: { isPrivate: true, seatsTaken: 3 },
      }),
    ).rejects.toThrow();
  });

  it('cannot attach a departure to another organization’s service', async () => {
    const theirs = await service(orgB);
    await expect(
      db.departure.create({
        data: {
          organizationId: orgA,
          serviceId: theirs,
          startsAt: new Date('2027-09-01'),
          capacity: 5,
        },
      }),
    ).rejects.toThrow();
  });
});

describe('scheduling by departure period (ADR-0014)', () => {
  const periods = [
    { name: 'Morning', startTime: '08:00' },
    { name: 'Afternoon', startTime: '13:30' },
  ];

  it('creates departures at the chosen periods, keeping each period name', async () => {
    const serviceId = await service(orgA, { departurePeriods: periods });
    const res = await schedule({
      serviceId,
      startDate: '2027-03-01',
      endDate: '2027-03-02',
      periods: ['afternoon', 'Morning'],
    });
    expect(res.status).toBe(201);
    const { departures } = createDeparturesResponseSchema.parse(res.body);
    expect(departures.map((d) => [d.localDate, d.localTime, d.periodName])).toEqual([
      ['2027-03-01', '08:00', 'Morning'],
      ['2027-03-01', '13:30', 'Afternoon'],
      ['2027-03-02', '08:00', 'Morning'],
      ['2027-03-02', '13:30', 'Afternoon'],
    ]);

    const listed = departuresResponseSchema.parse(
      (await list(staff, { from: '2027-03-01', to: '2027-03-01', serviceId })).body,
    ).departures;
    expect(listed.map((d) => d.periodName)).toEqual(['Morning', 'Afternoon']);
  });

  it('refuses times on a tour with periods, and an unknown period', async () => {
    const serviceId = await service(orgA, { departurePeriods: periods });
    const byTime = await schedule({ serviceId, startDate: '2027-03-01', times: ['08:00'] });
    expect(byTime.status).toBe(400);
    expect(errorOf(byTime).message).toBe(
      'This tour is scheduled by departure period: Morning, Afternoon.',
    );
    const unknown = await schedule({ serviceId, startDate: '2027-03-01', periods: ['Night'] });
    expect(unknown.status).toBe(400);
    expect(errorOf(unknown).message).toBe('This tour has no departure period called "Night".');
    expect(await db.departure.count({ where: { serviceId } })).toBe(0);
  });

  it('refuses periods on a tour without them, and both or neither in one request', async () => {
    const serviceId = await service(orgA);
    const byPeriod = await schedule({
      serviceId,
      startDate: '2027-03-01',
      periods: ['Morning'],
    });
    expect(byPeriod.status).toBe(400);
    expect(errorOf(byPeriod).message).toBe(
      'This tour has no departure periods. Enter start times.',
    );
    for (const extra of [{ times: ['08:00'], periods: ['Morning'] }, {}]) {
      const res = await schedule({ serviceId, startDate: '2027-03-01', ...extra });
      expect(res.status).toBe(400);
    }
    expect(await db.departure.count({ where: { serviceId } })).toBe(0);
  });

  it('departures scheduled by time have no period name', async () => {
    const departure = await createOne(await service(orgA));
    expect(departure.periodName).toBeNull();
  });
});

describe('open dates in the staff list (ADR-0015)', () => {
  const DAY_MS = 86400000;
  const morning = [{ name: 'Morning', startTime: '08:00' }];
  const day = (days: number) => toLocal(new Date(Date.now() + days * DAY_MS), 'Asia/Manila').date;
  const at8 = (date: string) => fromLocal(date, '08:00', 'Asia/Manila');
  const listed = async (query: Record<string, string>, who = staff, org = orgA) => {
    const res = await list(who, query, org);
    expect(res.status).toBe(200);
    return departuresResponseSchema.parse(res.body).departures;
  };

  it('lists open dates of drafts and published tours, not archived ones, with no departure row', async () => {
    const draft = await service(orgA, { departurePeriods: morning, name: `Draft ${tag}` });
    const archived = await service(orgA, { departurePeriods: morning, status: 'ARCHIVED' });
    const rows = await listed({ from: day(3), to: day(4), serviceId: draft });
    expect(rows).toEqual(
      [day(3), day(4)].map((date) => ({
        id: null,
        serviceId: draft,
        serviceName: `Draft ${tag}`,
        serviceKind: 'TOUR',
        startsAt: at8(date).toISOString(),
        localDate: date,
        localTime: '08:00',
        capacity: 20,
        seatsTaken: 0,
        seatsLeft: 20,
        isPrivate: false,
        periodName: 'Morning',
        status: 'SCHEDULED',
        closedByPackage: false,
        dateClosed: false,
      })),
    );
    expect(await listed({ from: day(3), to: day(4), serviceId: archived })).toEqual([]);
    expect(await db.departure.count({ where: { serviceId: draft } })).toBe(0);
  });

  it('keeps departures on closed dates and off weekdays listed, marked closed, with no open dates there', async () => {
    const offDay = weekdayOf(day(4));
    const serviceId = await service(orgA, {
      departurePeriods: morning,
      operatingWeekdays: [1, 2, 3, 4, 5, 6, 7].filter((d) => d !== offDay),
    });
    await db.serviceClosedDate.create({
      data: { organizationId: orgA, serviceId, date: new Date(`${day(5)}T00:00:00Z`) },
    });
    const booked = await db.departure.create({
      data: { organizationId: orgA, serviceId, startsAt: at8(day(5)), capacity: 20, seatsTaken: 4 },
    });
    const rows = await listed({ from: day(3), to: day(5), serviceId });
    expect(rows.map((d) => [d.localDate, d.id, d.dateClosed])).toEqual([
      [day(3), null, false],
      [day(5), booked.id, true],
    ]);
  });

  it('shows open dates only from now on, beside cancelled departures, and not when only cancelled ones are asked for', async () => {
    const serviceId = await service(orgA, { departurePeriods: morning });
    expect(await listed({ from: day(-3), to: day(-1), serviceId })).toEqual([]);
    expect(await listed({ from: day(3), to: day(3), serviceId, status: 'CANCELLED' })).toEqual([]);
    expect(await listed({ from: day(3), to: day(3), serviceId, status: 'SCHEDULED' })).toHaveLength(
      1,
    );
    await db.departure.create({
      data: {
        organizationId: orgA,
        serviceId,
        startsAt: at8(day(3)),
        capacity: 20,
        status: 'CANCELLED',
      },
    });
    // The cancelled departure stays listed, and its start is open again beside it.
    const rows = await listed({ from: day(3), to: day(3), serviceId });
    expect(rows.map((d) => [d.status, d.id === null]).sort()).toEqual([
      ['CANCELLED', false],
      ['SCHEDULED', true],
    ]);
  });

  it("never lists another organization's open dates", async () => {
    const serviceId = await service(orgA, { departurePeriods: morning });
    expect(await listed({ from: day(3), to: day(3), serviceId }, ownerB, orgB)).toEqual([]);
    const all = await listed({ from: day(3), to: day(3) }, ownerB, orgB);
    expect(all.some((d) => d.serviceId === serviceId)).toBe(false);
  });

  it('marks a departure changed on a closed date', async () => {
    const serviceId = await service(orgA, { departurePeriods: morning });
    const row = await db.departure.create({
      data: { organizationId: orgA, serviceId, startsAt: at8(day(6)), capacity: 20 },
    });
    await db.serviceClosedDate.create({
      data: { organizationId: orgA, serviceId, date: new Date(`${day(6)}T00:00:00Z`) },
    });
    const res = await write('patch', owner, `/${row.id}`, { capacity: 25 });
    expect(res.status).toBe(200);
    expect(departureResponseSchema.parse(res.body).departure).toMatchObject({
      capacity: 25,
      dateClosed: true,
    });
  });
});
