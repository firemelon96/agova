import { randomUUID } from 'node:crypto';
import { createCredentialUser } from '@agova/auth';
import {
  bookingResponseSchema,
  bookingsResponseSchema,
  createDeparturesResponseSchema,
  errorResponseSchema,
  guestBookingResponseSchema,
  overviewReportSchema,
  publicCatalogResponseSchema,
  publicDeparturesResponseSchema,
  serviceResponseSchema,
  servicesResponseSchema,
  SERVICES_PER_ORGANIZATION_MAX,
} from '@agova/validation';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  GUEST_WHOLE_VEHICLE_MESSAGE,
  PICKUP_REQUIRED_MESSAGE,
  PLACES_ONLY_TRANSFER_MESSAGE,
  TRANSFER_TRIP_MESSAGE,
} from '../../src/bookings/bookings';
import { TRANSFER_NOT_CLOSED } from '../../src/catalog/closed-dates';
import { KIND_LOCKED, KIND_LOCKED_BY_TRIPS, ROUTE_LOCKED } from '../../src/catalog/services';
import { toLocal, weekdayOf } from '../../src/departures/local-time';
import { createOrganization } from '../../src/organizations/service';
import { PLACE_HIDDEN } from '../../src/public/bookings';
import { buildTestApp, nextClientIp, WEB_ORIGIN } from '../helpers';
import { integrationDb } from './db';

// Transfers (ADR-0020) against real PostgreSQL: one-way trips on a route, scheduled by staff,
// booked with a pick-up place, by seat or the whole vehicle.
//   Org A (Asia/Manila): owner, staff.   Org B: ownerB.
const db = integrationDb();
const { app, auth } = buildTestApp({ db });
const tag = randomUUID();
const short = tag.slice(0, 8);
const password = `Pw-${randomUUID()}`;
const DAY = 86400000;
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

let owner: Person, staff: Person, ownerB: Person;
let orgA: string, orgB: string;
const slugA = `tf-${short}`;
const timezone = 'Asia/Manila';

beforeAll(async () => {
  [owner, staff, ownerB] = (await Promise.all(['owner', 'staff', 'ownerb'].map(person))) as [
    Person,
    Person,
    Person,
  ];
  orgA = (
    await createOrganization(db, {
      name: `Transfers ${tag}`,
      timezone,
      currency: 'PHP',
      slug: slugA,
      ownerUserId: owner.id,
    })
  ).id;
  orgB = (await createOrganization(db, { name: `B ${tag}`, timezone, ownerUserId: ownerB.id })).id;
  orgIds.push(orgA, orgB);
  await db.organization.update({
    where: { id: orgA },
    data: { serviceLimit: SERVICES_PER_ORGANIZATION_MAX },
  });
  await db.membership.create({ data: { organizationId: orgA, userId: staff.id, role: 'STAFF' } });
});

afterAll(async () => {
  await db.booking.deleteMany({ where: { organizationId: { in: orgIds } } });
  await db.organization.deleteMany({ where: { id: { in: orgIds } } });
  await db.user.deleteMany({ where: { email: { in: userEmails } } });
  await db.$disconnect();
});

const api = (org: string, path: string) => `/api/v1/organizations/${org}${path}`;

function send(
  method: 'post' | 'patch' | 'put',
  who: Person,
  org: string,
  path: string,
  body: object = {},
) {
  return request(app)
    [method](api(org, path))
    .set('origin', WEB_ORIGIN)
    .set('cookie', who.cookie)
    .send(body);
}

function errorOf(res: request.Response) {
  return errorResponseSchema.parse(res.body).error;
}

/** The local date `days` from today in Manila. */
const dateIn = (days: number) => toLocal(new Date(Date.now() + days * DAY), timezone).date;

const transferBody = (extra: object = {}) => ({
  name: `Van ${randomUUID().slice(0, 8)}`,
  kind: 'TRANSFER',
  routeFrom: 'Puerto Princesa',
  routeTo: 'El Nido',
  durationMinutes: 330,
  defaultCapacity: 12,
  adultPrice: 70000,
  privatePrice: 600000,
  ...extra,
});

/** A published transfer made through the API, as an owner makes one. */
async function transfer(extra: object = {}): Promise<string> {
  const res = await send('post', owner, orgA, '/services', transferBody(extra));
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const { service } = serviceResponseSchema.parse(res.body);
  await db.service.update({ where: { id: service.id }, data: { status: 'PUBLISHED' } });
  return service.id;
}

/** One trip of `serviceId` at 08:00 on `date`, scheduled through the API. */
async function trip(serviceId: string, date = dateIn(10)): Promise<string> {
  const res = await send('post', owner, orgA, '/departures', {
    serviceId,
    startDate: date,
    times: ['08:00'],
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const [departure] = createDeparturesResponseSchema.parse(res.body).departures;
  if (!departure?.id) throw new Error('No trip scheduled');
  expect(departure.serviceKind).toBe('TRANSFER');
  return departure.id;
}

const staffBooking = (departureId: string, extra: object = {}) => ({
  idempotencyKey: randomUUID(),
  departureId,
  adults: 2,
  source: 'WALK_IN',
  guest: { name: 'Juan Dela Cruz', phone: '0917 123 4567' },
  pickupPlace: 'Hotel Centro, Rizal Ave',
  ...extra,
});

describe('transfer services', () => {
  it('creates a transfer with its route, and refuses what a transfer does not have', async () => {
    const res = await send('post', owner, orgA, '/services', transferBody());
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const { service } = serviceResponseSchema.parse(res.body);
    expect(service).toMatchObject({
      kind: 'TRANSFER',
      routeFrom: 'Puerto Princesa',
      routeTo: 'El Nido',
      tourType: 'DAY',
    });

    const noRoute = await send('post', owner, orgA, '/services', transferBody({ routeTo: null }));
    expect(noRoute.status).toBe(400);
    const periods = await send(
      'post',
      owner,
      orgA,
      '/services',
      transferBody({ departurePeriods: [{ name: 'Morning', startTime: '08:00' }] }),
    );
    expect(periods.status).toBe(400);
    const tourWithRoute = await send(
      'post',
      owner,
      orgA,
      '/services',
      transferBody({ kind: 'TOUR' }),
    );
    expect(tourWithRoute.status).toBe(400);
  });

  it('keeps the kind once the service has a booking, past or cancelled ones included', async () => {
    const serviceId = await transfer();
    // Before any booking the kind can still change, with the route cleared.
    const unbooked = await transfer();
    const toTour = await send('patch', owner, orgA, `/services/${unbooked}`, {
      kind: 'TOUR',
      routeFrom: null,
      routeTo: null,
    });
    expect(toTour.status, JSON.stringify(toTour.body)).toBe(200);

    const departureId = await trip(serviceId);
    const made = await send('post', owner, orgA, '/bookings', staffBooking(departureId));
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const { booking } = bookingResponseSchema.parse(made.body);
    await send('post', owner, orgA, `/bookings/${booking.id}/cancel`, { reason: 'Test' });

    const res = await send('patch', owner, orgA, `/services/${serviceId}`, {
      kind: 'TOUR',
      routeFrom: null,
      routeTo: null,
    });
    expect(res.status).toBe(409);
    expect(errorOf(res).message).toBe(KIND_LOCKED);
    // Other changes still save.
    const renamed = await send('patch', owner, orgA, `/services/${serviceId}`, {
      routeTo: 'El Nido town',
    });
    expect(renamed.status).toBe(200);
  });

  it('keeps the kind while the transfer has upcoming trips, booked or not', async () => {
    const serviceId = await transfer();
    const departureId = await trip(serviceId);
    const toTour = { kind: 'TOUR', routeFrom: null, routeTo: null };
    const res = await send('patch', owner, orgA, `/services/${serviceId}`, toTour);
    expect(res.status).toBe(409);
    expect(errorOf(res).message).toBe(KIND_LOCKED_BY_TRIPS);

    // Once the trip is deleted, the kind can change.
    const deleted = await request(app)
      .delete(api(orgA, `/departures/${departureId}`))
      .set('origin', WEB_ORIGIN)
      .set('cookie', owner.cookie);
    expect(deleted.status, JSON.stringify(deleted.body)).toBeLessThan(300);
    const changed = await send('patch', owner, orgA, `/services/${serviceId}`, toTour);
    expect(changed.status, JSON.stringify(changed.body)).toBe(200);
  });

  it('keeps the route while a booked trip is not over; other changes still save', async () => {
    const serviceId = await transfer();
    const departureId = await trip(serviceId);
    const made = await send('post', owner, orgA, '/bookings', staffBooking(departureId));
    expect(made.status, JSON.stringify(made.body)).toBe(201);

    for (const change of [{ routeFrom: 'Roxas' }, { routeTo: 'Port Barton' }]) {
      const res = await send('patch', owner, orgA, `/services/${serviceId}`, change);
      expect(res.status).toBe(409);
      expect(errorOf(res).message).toBe(ROUTE_LOCKED);
    }
    const priced = await send('patch', owner, orgA, `/services/${serviceId}`, {
      adultPrice: 75000,
    });
    expect(priced.status, JSON.stringify(priced.body)).toBe(200);

    // Once the booking is cancelled, the route can change.
    const { booking } = bookingResponseSchema.parse(made.body);
    await send('post', owner, orgA, `/bookings/${booking.id}/cancel`, { reason: 'Test' });
    const moved = await send('patch', owner, orgA, `/services/${serviceId}`, {
      routeTo: 'Port Barton',
    });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
  });
});

describe('scheduling transfer trips', () => {
  it('lets owners schedule trips with the vehicle seats; not staff or other organizations', async () => {
    const serviceId = await transfer();
    const date = dateIn(12);
    const res = await send('post', owner, orgA, '/departures', {
      serviceId,
      startDate: date,
      times: ['06:00', '13:00'],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const { departures } = createDeparturesResponseSchema.parse(res.body);
    expect(departures.map((d) => [d.localTime, d.capacity])).toEqual([
      ['06:00', 12],
      ['13:00', 12],
    ]);

    const body = { serviceId, startDate: dateIn(13), times: ['08:00'] };
    expect((await send('post', staff, orgA, '/departures', body)).status).toBe(403);
    // Not a member of org A: as if it did not exist.
    expect((await send('post', ownerB, orgA, '/departures', body)).status).toBe(404);
    // Org B's owner, in their own organization, cannot reach org A's transfer.
    expect((await send('post', ownerB, orgB, '/departures', body)).status).toBe(404);
    expect(await db.departure.count({ where: { serviceId } })).toBe(2);
  });

  it("lists each transfer's last upcoming trip, in this organization only", async () => {
    const serviceId = await transfer();
    const unscheduled = await transfer();
    await trip(serviceId, dateIn(20));
    await trip(serviceId, dateIn(25));
    const tourService = await db.service.findFirst({
      where: { organizationId: orgA, kind: 'TOUR' },
      select: { id: true },
    });

    const list = await request(app)
      .get(api(orgA, '/services'))
      .set('origin', WEB_ORIGIN)
      .set('cookie', staff.cookie);
    expect(list.status).toBe(200);
    const { tripsThrough } = servicesResponseSchema.parse(list.body);
    expect(tripsThrough[serviceId]).toBe(dateIn(25));
    expect(tripsThrough).not.toHaveProperty(unscheduled);
    if (tourService) expect(tripsThrough).not.toHaveProperty(tourService.id);

    // Another organization's list says nothing of org A's trips.
    const other = await request(app)
      .get(api(orgB, '/services'))
      .set('origin', WEB_ORIGIN)
      .set('cookie', ownerB.cookie);
    expect(servicesResponseSchema.parse(other.body).tripsThrough).not.toHaveProperty(serviceId);
  });

  it('lists and downloads the bookings of one type, each saying its type', async () => {
    const transferId = await transfer();
    const transferTrip = await trip(transferId, dateIn(40));
    const tour = await db.service.create({
      data: {
        organizationId: orgA,
        name: `Tour ${randomUUID().slice(0, 8)}`,
        status: 'PUBLISHED',
        durationMinutes: 480,
        defaultCapacity: 10,
        adultPrice: 150000,
      },
    });
    const tourTrip = await db.departure.create({
      data: {
        organizationId: orgA,
        serviceId: tour.id,
        startsAt: new Date(Date.now() + 40 * DAY),
        capacity: 10,
      },
    });
    const made = await Promise.all([
      send('post', owner, orgA, '/bookings', staffBooking(transferTrip)),
      send('post', owner, orgA, '/bookings', staffBooking(tourTrip.id, { pickupPlace: undefined })),
    ]);
    const [byTransfer, byTour] = made.map((res) => {
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      return bookingResponseSchema.parse(res.body).booking;
    });
    expect(byTransfer?.departure?.serviceKind).toBe('TRANSFER');
    expect(byTour?.departure?.serviceKind).toBe('TOUR');

    const range = { from: dateIn(38), to: dateIn(42) };
    const listed = async (kind?: string) => {
      const res = await request(app)
        .get(api(orgA, '/bookings'))
        .query({ ...range, ...(kind ? { kind } : {}) })
        .set('cookie', staff.cookie);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      return bookingsResponseSchema.parse(res.body).bookings.map((b) => b.id);
    };
    expect(await listed()).toEqual(expect.arrayContaining([byTransfer?.id, byTour?.id]));
    const transfers = await listed('TRANSFER');
    expect(transfers).toContain(byTransfer?.id);
    expect(transfers).not.toContain(byTour?.id);
    const tours = await listed('TOUR');
    expect(tours).toContain(byTour?.id);
    expect(tours).not.toContain(byTransfer?.id);

    // Rentals are a kind (ADR-0021); this organization has none.
    expect(await listed('RENTAL')).toEqual([]);
    const bad = await request(app)
      .get(api(orgA, '/bookings'))
      .query({ ...range, kind: 'STAY' })
      .set('cookie', staff.cookie);
    expect(bad.status).toBe(400);

    const csv = await request(app)
      .get(api(orgA, '/bookings/export'))
      .query({ ...range, kind: 'TRANSFER' })
      .set('cookie', owner.cookie);
    expect(csv.status).toBe(200);
    expect(csv.text).toContain(byTransfer?.reference);
    expect(csv.text).not.toContain(byTour?.reference);
  });

  it('refuses closed dates and open-start seats for a transfer', async () => {
    const serviceId = await transfer();
    const close = await send(
      'put',
      owner,
      orgA,
      `/services/${serviceId}/closed-dates/${dateIn(9)}`,
    );
    expect(close.status).toBe(400);
    expect(errorOf(close).message).toBe(TRANSFER_NOT_CLOSED);
    expect(await db.serviceClosedDate.count({ where: { serviceId } })).toBe(0);

    const startsAt = new Date(Date.now() + 9 * DAY);
    startsAt.setUTCHours(0, 0, 0, 0);
    const seats = await send('put', owner, orgA, '/departures/by-start', {
      serviceId,
      startsAt: startsAt.toISOString(),
      capacity: 8,
    });
    expect(seats.status).toBe(400);
    expect(await db.departure.count({ where: { serviceId } })).toBe(0);
  });
});

describe('booking a transfer', () => {
  it('books a scheduled trip with a pick-up place, on any weekday', async () => {
    const date = dateIn(11);
    // Operating weekdays belong to tours: a transfer trip is bookable whatever they say.
    const serviceId = await transfer({
      operatingWeekdays: [weekdayOf(date) === 1 ? 2 : 1],
    });
    const departureId = await trip(serviceId, date);
    const res = await send(
      'post',
      owner,
      orgA,
      '/bookings',
      staffBooking(departureId, { dropoffPlace: 'Corong-Corong' }),
    );
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const { booking } = bookingResponseSchema.parse(res.body);
    expect(booking).toMatchObject({
      pickupPlace: 'Hotel Centro, Rizal Ave',
      dropoffPlace: 'Corong-Corong',
      seatsHeld: 2,
      departure: { routeFrom: 'Puerto Princesa', routeTo: 'El Nido' },
    });
  });

  it('needs a pick-up place for a transfer and refuses places on a tour', async () => {
    const serviceId = await transfer();
    const departureId = await trip(serviceId);
    const none = await send(
      'post',
      owner,
      orgA,
      '/bookings',
      staffBooking(departureId, { pickupPlace: undefined }),
    );
    expect(none.status).toBe(400);
    expect(errorOf(none).message).toBe(PICKUP_REQUIRED_MESSAGE);

    const tour = await db.service.create({
      data: {
        organizationId: orgA,
        name: `Tour ${short}`,
        status: 'PUBLISHED',
        durationMinutes: 480,
        defaultCapacity: 10,
        adultPrice: 150000,
      },
    });
    const tourTrip = await db.departure.create({
      data: {
        organizationId: orgA,
        serviceId: tour.id,
        startsAt: new Date(Date.now() + 10 * DAY),
        capacity: 10,
      },
    });
    const placed = await send('post', owner, orgA, '/bookings', staffBooking(tourTrip.id));
    expect(placed.status).toBe(400);
    expect(errorOf(placed).message).toBe(PLACES_ONLY_TRANSFER_MESSAGE);
    expect(
      await db.booking.count({ where: { departureId: { in: [departureId, tourTrip.id] } } }),
    ).toBe(0);
  });

  it('has no open starts: only scheduled trips are booked', async () => {
    const serviceId = await transfer();
    const startsAt = new Date(Date.now() + 10 * DAY);
    startsAt.setUTCHours(0, 0, 0, 0);
    const res = await send('post', owner, orgA, '/bookings', {
      ...staffBooking('unused'),
      departureId: undefined,
      start: { serviceId, startsAt: startsAt.toISOString() },
    });
    expect(res.status).toBe(400);
    expect(errorOf(res).message).toBe(TRANSFER_TRIP_MESSAGE);
    expect(await db.departure.count({ where: { serviceId } })).toBe(0);
  });

  it('offers the whole vehicle only on a trip with no seats taken', async () => {
    const serviceId = await transfer();
    const empty = await trip(serviceId, dateIn(5));
    const whole = await send(
      'post',
      owner,
      orgA,
      '/bookings',
      staffBooking(empty, { isPrivate: true }),
    );
    expect(whole.status, JSON.stringify(whole.body)).toBe(201);
    expect(await db.departure.findUniqueOrThrow({ where: { id: empty } })).toMatchObject({
      isPrivate: true,
      seatsTaken: 12,
    });
    // Saved, listed and reported as the whole vehicle, not a private trip.
    const { booking } = bookingResponseSchema.parse(whole.body);
    expect(booking.price.lines.find((l) => l.kind === 'PRIVATE')?.label).toBe('Whole vehicle');
    const overview = await request(app)
      .get(api(orgA, '/reports/overview'))
      .set('cookie', owner.cookie);
    expect(overview.status).toBe(200);
    const report = overviewReportSchema.parse(overview.body);
    expect(report.nextDepartures.find((d) => d.departureId === empty)?.serviceKind).toBe(
      'TRANSFER',
    );
    expect(report.recentBookings.find((r) => r.id === booking.id)?.serviceKind).toBe('TRANSFER');

    const shared = await trip(serviceId, dateIn(15));
    expect((await send('post', owner, orgA, '/bookings', staffBooking(shared))).status).toBe(201);
    const late = await send(
      'post',
      owner,
      orgA,
      '/bookings',
      staffBooking(shared, { isPrivate: true }),
    );
    expect(late.status).toBe(409);
    expect(errorOf(late).message).toBe(
      'This departure already has bookings. The whole vehicle needs every seat free.',
    );
    const joining = await send('post', owner, orgA, '/bookings', staffBooking(empty));
    expect(joining.status).toBe(409);
    expect(errorOf(joining).message).toBe('The whole vehicle is booked on this trip.');
    const seats = await send('patch', owner, orgA, `/departures/${empty}`, { capacity: 14 });
    expect(seats.status).toBe(409);
    expect(errorOf(seats).message).toBe(
      'The whole vehicle is booked on this trip. Seats cannot change.',
    );
  });

  it('edits the places with the guest details; a tour booking takes none', async () => {
    const serviceId = await transfer();
    const departureId = await trip(serviceId, dateIn(16));
    const made = await send(
      'post',
      owner,
      orgA,
      '/bookings',
      staffBooking(departureId, { dropoffPlace: 'Port' }),
    );
    const { booking } = bookingResponseSchema.parse(made.body);
    const edit = (extra: object) =>
      send('patch', staff, orgA, `/bookings/${booking.id}`, {
        guest: { name: 'Juan Dela Cruz', phone: '0917 123 4567', email: null },
        sourceNote: '',
        notes: '',
        ...extra,
      });

    const moved = await edit({ pickupPlace: 'Airport arrivals', dropoffPlace: null });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    expect(bookingResponseSchema.parse(moved.body).booking).toMatchObject({
      pickupPlace: 'Airport arrivals',
      dropoffPlace: null,
    });
    // Left out: unchanged.
    const kept = await edit({ notes: 'Two bags' });
    expect(bookingResponseSchema.parse(kept.body).booking.pickupPlace).toBe('Airport arrivals');
    // Another organization cannot edit it.
    const other = await send('patch', ownerB, orgB, `/bookings/${booking.id}`, {
      guest: { name: 'X', phone: '0917 000 0000', email: null },
      sourceNote: '',
      notes: '',
      pickupPlace: 'Elsewhere',
    });
    expect(other.status).toBe(404);
    expect((await db.booking.findUniqueOrThrow({ where: { id: booking.id } })).pickupPlace).toBe(
      'Airport arrivals',
    );
  });
});

describe('transfers for guests', () => {
  it('lists the transfer and its trips, and books one online with the pick-up place', async () => {
    const serviceId = await transfer();
    const date = dateIn(17);
    const departureId = await trip(serviceId, date);

    const catalog = await request(app).get(`/api/v1/public/organizations/${slugA}`);
    expect(catalog.status).toBe(200);
    const listed = publicCatalogResponseSchema
      .parse(catalog.body)
      .services.find((s) => s.id === serviceId);
    expect(listed).toMatchObject({
      kind: 'TRANSFER',
      routeFrom: 'Puerto Princesa',
      routeTo: 'El Nido',
    });

    const trips = await request(app)
      .get(`/api/v1/public/organizations/${slugA}/departures`)
      .query({ serviceId, from: date, to: date });
    expect(trips.status, JSON.stringify(trips.body)).toBe(200);
    const { departures } = publicDeparturesResponseSchema.parse(trips.body);
    // Every seat of the vehicle is sent too, for the picture of its seats; a tour's is not.
    expect(
      departures
        .filter((d) => d.serviceId === serviceId)
        .map((d) => [d.id, d.seatsLeft, d.capacity]),
    ).toEqual([[departureId, 12, 12]]);

    const res = await request(app)
      .post(`/api/v1/public/organizations/${slugA}/bookings`)
      .set('origin', WEB_ORIGIN)
      .set('x-forwarded-for', nextClientIp())
      .send({
        idempotencyKey: randomUUID(),
        departureId,
        adults: 1,
        guest: { name: 'Ana Reyes', phone: '0917 765 4321', email: 'ana@example.test' },
        pickupPlace: 'www.example.test/hotel',
        dropoffPlace: 'Corong-Corong',
      });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const { booking } = guestBookingResponseSchema.parse(res.body);
    expect(booking).toMatchObject({
      routeFrom: 'Puerto Princesa',
      routeTo: 'El Nido',
      // A place that reads like a web address is not shown on the guest's page, as names.
      pickupPlace: PLACE_HIDDEN,
      dropoffPlace: 'Corong-Corong',
      travelMinutes: 330,
    });
    // Staff see what the guest typed.
    const saved = await db.booking.findFirstOrThrow({ where: { departureId } });
    expect(saved.pickupPlace).toBe('www.example.test/hotel');
  });

  it('sends a guest who wants the whole vehicle to the business without a deposit', async () => {
    const serviceId = await transfer();
    const departureId = await trip(serviceId, dateIn(19));
    const res = await request(app)
      .post(`/api/v1/public/organizations/${slugA}/bookings`)
      .set('origin', WEB_ORIGIN)
      .set('x-forwarded-for', nextClientIp())
      .send({
        idempotencyKey: randomUUID(),
        departureId,
        adults: 1,
        isPrivate: true,
        guest: { name: 'Ana Reyes', phone: '0917 765 4321', email: 'ana@example.test' },
        pickupPlace: 'Hotel Centro',
      });
    expect(res.status).toBe(409);
    expect(errorOf(res).message).toBe(GUEST_WHOLE_VEHICLE_MESSAGE);
  });

  it('refuses an online transfer booking without a pick-up place', async () => {
    const serviceId = await transfer();
    const departureId = await trip(serviceId, dateIn(18));
    const res = await request(app)
      .post(`/api/v1/public/organizations/${slugA}/bookings`)
      .set('origin', WEB_ORIGIN)
      .set('x-forwarded-for', nextClientIp())
      .send({
        idempotencyKey: randomUUID(),
        departureId,
        adults: 1,
        guest: { name: 'Ana Reyes', phone: '0917 765 4321', email: 'ana@example.test' },
      });
    expect(res.status).toBe(400);
    expect(errorOf(res).message).toBe(PICKUP_REQUIRED_MESSAGE);
  });
});
