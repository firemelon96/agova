import { randomInt, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { config } from 'dotenv';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createDbClient } from '../src/index';

// The database rules accommodation rests on (ADR-0022), against a real PostgreSQL: rooms are held
// by the night on the rentals' units, a house's booking holds every room in it, and neither can be
// sold twice. The API checks the same rules first; these prove the database refuses what slips
// past it.
config({ path: fileURLToPath(new URL('../../../.env', import.meta.url)), quiet: true });

const databaseUrl = process.env['DATABASE_URL'];
if (!databaseUrl) {
  throw new Error('DATABASE_URL is required for database integration tests.');
}

const db = createDbClient(databaseUrl);
type Tx = Parameters<Parameters<typeof db.$transaction>[0]>[0];

const orgA = randomUUID();
const orgB = randomUUID();
const garden = randomUUID();
const gardenRooms = [randomUUID(), randomUUID()] as const;
const house = randomUUID();
const queen = randomUUID();
const family = randomUUID();
const queenRoom = randomUUID();
const familyRooms = [randomUUID(), randomUUID()] as const;
const loft = randomUUID();
const kayaks = randomUUID();
const tour = randomUUID();
const foreign = randomUUID();

/** Local midnight in Manila on a day of January 2030: a night runs from one to the next. */
const night = (day: number) => new Date(`2030-01-${String(day).padStart(2, '0')}T00:00:00+08:00`);
const date = (iso: string) => new Date(`${iso}T00:00:00Z`);

const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const reference = () =>
  Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');

const stay = {
  kind: 'ACCOMMODATION' as const,
  joinerEnabled: false,
  durationMinutes: 1440,
  defaultCapacity: 1,
  guestsPerUnit: 3,
  adultsIncluded: 2,
  extraAdultFee: 50000,
  nightlyPrice: 300000,
  minNights: 1,
  checkInMinute: 14 * 60,
  checkOutMinute: 11 * 60,
  depositPercent: 50,
  refundDays: 14,
  rentalPlace: 'Corong-Corong, El Nido',
  listingDetails: {},
};

interface Stay {
  service: string;
  /** Unit and the service it belongs to. */
  units: readonly (readonly [unit: string, service: string])[];
  from: number;
  to: number;
  status?: 'PENDING' | 'CONFIRMED';
  data?: object;
}

async function insertStay(tx: Tx, s: Stay): Promise<string> {
  const id = randomUUID();
  await tx.booking.create({
    data: {
      id,
      organizationId: orgA,
      idempotencyKey: randomUUID(),
      reference: reference(),
      status: s.status ?? 'CONFIRMED',
      holdExpiresAt: s.status === 'PENDING' ? new Date(Date.now() + 15 * 60000) : null,
      adults: 2,
      children: 1,
      seatsHeld: 3,
      source: 'WALK_IN',
      guestName: 'Grace Tan',
      guestPhone: '+639170000000',
      currency: 'PHP',
      priceLines: [],
      serviceName: 'Garden room',
      listPriceAmount: 600000,
      priceAmount: 600000,
      includedFeesAmount: 0,
      payOnDayAmount: 0,
      totalAmount: 600000,
      rentalServiceId: s.service,
      rentalStartsAt: night(s.from),
      rentalEndsAt: night(s.to),
      rentalUnitCount: s.units.length,
      rentalPeriodUnit: 'NIGHT',
      checkInMinute: 14 * 60,
      checkOutMinute: 11 * 60,
      refundDays: 14,
      ...s.data,
    },
  });
  return id;
}

async function book(s: Stay, pause = 0, lock = true): Promise<string> {
  return db.$transaction(async (tx) => {
    // As the API does: the service's row is locked first.
    if (lock) {
      await tx.$executeRaw`SELECT 1 FROM service WHERE id = ${s.service}::uuid FOR NO KEY UPDATE`;
    }
    const id = await insertStay(tx, s);
    for (const [unit, service] of s.units) {
      await tx.$executeRaw`
        INSERT INTO rental_hold (id, "organizationId", "serviceId", "unitServiceId", "bookingId",
          "unitId", period)
        VALUES (${randomUUID()}::uuid, ${orgA}::uuid, ${s.service}::uuid, ${service}::uuid,
          ${id}::uuid, ${unit}::uuid,
          tstzrange(${night(s.from)}::timestamptz, ${night(s.to)}::timestamptz, '[)'))`;
    }
    if (pause) await tx.$executeRaw`SELECT pg_sleep(${pause}::float8)`;
    return id;
  });
}

const gardenStay = (n: 0 | 1, from: number, to: number): Stay => ({
  service: garden,
  units: [[gardenRooms[n], garden]],
  from,
  to,
});
const wholeHouse = (from: number, to: number): Stay => ({
  service: house,
  units: [
    [queenRoom, queen],
    [familyRooms[0], family],
    [familyRooms[1], family],
  ],
  from,
  to,
});

beforeAll(async () => {
  await db.organization.createMany({
    data: [
      { id: orgA, name: 'Stays A', timezone: 'Asia/Manila' },
      { id: orgB, name: 'Stays B', timezone: 'Asia/Manila' },
    ],
  });
  const room = { ...stay, organizationId: orgA };
  await db.service.createMany({
    data: [
      { ...room, id: garden, name: 'Garden room', defaultCapacity: 2 },
      { ...room, id: house, name: 'Palm House', guestsPerUnit: 8, adultsIncluded: 6 },
      { ...room, id: queen, name: 'Queen room' },
      { ...room, id: family, name: 'Family room', defaultCapacity: 2 },
      { ...room, id: loft, name: 'Loft' },
      { ...stay, organizationId: orgB, id: foreign, name: 'Other room' },
    ],
  });
  await db.service.create({
    data: {
      id: kayaks,
      organizationId: orgA,
      name: 'Kayak',
      kind: 'RENTAL',
      joinerEnabled: false,
      guestsPerUnit: 2,
      opensAtMinute: 420,
      closesAtMinute: 1020,
      rentalPlace: 'Beach hut',
      dailyPrice: 90000,
      minDays: 1,
      durationMinutes: 1440,
      defaultCapacity: 1,
    },
  });
  await db.service.create({
    data: {
      id: tour,
      organizationId: orgA,
      name: 'Island hopping',
      durationMinutes: 480,
      defaultCapacity: 10,
      adultPrice: 150000,
    },
  });
  await db.rentalUnit.createMany({
    data: [
      { id: gardenRooms[0], organizationId: orgA, serviceId: garden, number: 1 },
      { id: gardenRooms[1], organizationId: orgA, serviceId: garden, number: 2 },
      { id: queenRoom, organizationId: orgA, serviceId: queen, number: 1 },
      { id: familyRooms[0], organizationId: orgA, serviceId: family, number: 1 },
      { id: familyRooms[1], organizationId: orgA, serviceId: family, number: 2 },
    ],
  });
  for (const roomServiceId of [queen, family]) {
    await db.houseRoom.create({
      data: { roomServiceId, houseServiceId: house, organizationId: orgA },
    });
  }
});

afterEach(async () => {
  await db.booking.deleteMany({ where: { organizationId: orgA } });
  await db.rentalOutage.deleteMany({ where: { organizationId: orgA } });
  await db.serviceSeason.deleteMany({ where: { organizationId: orgA } });
});

afterAll(async () => {
  await db.booking.deleteMany({ where: { organizationId: orgA } });
  await db.organization.deleteMany({ where: { id: { in: [orgA, orgB] } } });
  await db.$disconnect();
});

describe('accommodation services', () => {
  it('refuses accommodation without its settings, or with those of another kind', async () => {
    const base = { ...stay, organizationId: orgA, name: 'Bad' };
    for (const bad of [
      { nightlyPrice: null },
      { minNights: 31 },
      { adultsIncluded: 4 },
      { checkOutMinute: 15 * 60 },
      { checkInMinute: 14 * 60 + 5 },
      { refundDays: null },
      { rentalPlace: null },
      { listingDetails: [] },
      { adultPrice: 100 },
      { durationMinutes: 480 },
    ]) {
      await expect(db.service.create({ data: { ...base, ...bad } })).rejects.toThrow(
        /service_accommodation_check/,
      );
    }
    await expect(db.service.create({ data: { ...base, dailyPrice: 100 } })).rejects.toThrow(
      /service_rental_check/,
    );
    await expect(
      db.service.update({ where: { id: kayaks }, data: { nightlyPrice: 100 } }),
    ).rejects.toThrow(/service_accommodation_check/);
    await expect(
      db.service.update({ where: { id: tour }, data: { rentalPlace: 'Pier' } }),
    ).rejects.toThrow(/service_rental_check/);
  });

  it('never becomes, or stops being, accommodation', async () => {
    for (const [id, kind] of [
      [garden, 'RENTAL'],
      [garden, 'TOUR'],
      [kayaks, 'ACCOMMODATION'],
      [tour, 'ACCOMMODATION'],
    ] as const) {
      await expect(db.service.update({ where: { id }, data: { kind } })).rejects.toThrow(
        /service_rental_kind_fixed/,
      );
    }
  });

  it('has no departures', async () => {
    await expect(
      db.departure.create({
        data: { organizationId: orgA, serviceId: garden, startsAt: night(3), capacity: 3 },
      }),
    ).rejects.toThrow(/rental_kind_matches/);
  });
});

describe('season prices', () => {
  const season = (firstNight: string, lastNight: string, more = {}) =>
    db.serviceSeason.create({
      data: {
        organizationId: orgA,
        serviceId: garden,
        name: 'Season',
        nightlyPrice: 450000,
        firstNight: date(firstNight),
        lastNight: date(lastNight),
        ...more,
      },
    });

  it('may overlap a longer or shorter season, never one of equal length', async () => {
    await season('2027-01-04', '2027-05-31');
    await season('2027-03-21', '2027-03-28');
    // The last night is one of its nights, so one starting on it overlaps.
    await expect(season('2027-03-28', '2027-04-04')).rejects.toThrow(
      /service_season_no_equal_overlap/,
    );
    await season('2027-03-29', '2027-04-05');
    // Another room type has its own seasons.
    await season('2027-03-21', '2027-03-28', { serviceId: queen });
  });

  it('refuses bad dates, names and prices, and other kinds and businesses', async () => {
    await expect(season('2027-01-04', '2027-01-03')).rejects.toThrow(/service_season_check/);
    await expect(season('2027-01-01', '2028-01-02')).rejects.toThrow(/service_season_check/);
    await expect(season('2027-01-01', '2027-01-02', { name: ' ' })).rejects.toThrow(
      /service_season_check/,
    );
    await expect(season('2027-01-01', '2027-01-02', { nightlyPrice: -1 })).rejects.toThrow(
      /service_season_check/,
    );
    await expect(season('2027-01-01', '2027-01-02', { serviceId: kayaks })).rejects.toThrow(
      /service_season_kind/,
    );
    await expect(season('2027-01-01', '2027-01-02', { serviceId: foreign })).rejects.toThrow(
      /foreign key/i,
    );
  });
});

describe('stays', () => {
  it('holds a room once a night, and lets it again the day a guest leaves', async () => {
    await book(gardenStay(0, 18, 21));
    await expect(book(gardenStay(0, 20, 22))).rejects.toThrow(/rental_hold_no_overlap/);
    await book(gardenStay(0, 21, 22));
    await book(gardenStay(1, 20, 22));
  });

  it('is by the night, and nothing else is', async () => {
    const day = { rentalPeriodUnit: 'DAY', checkInMinute: null, checkOutMinute: null };
    await expect(
      book({ ...gardenStay(0, 18, 21), data: { ...day, refundDays: null } }),
    ).rejects.toThrow(/only accommodation is booked by the night/);
    await expect(book({ service: kayaks, units: [], from: 18, to: 21 })).rejects.toThrow(
      /only accommodation is booked by the night/,
    );
  });

  it('keeps its times and refund terms, and counts no infants', async () => {
    for (const data of [{ checkInMinute: null }, { infants: 1, seatsHeld: 4 }]) {
      await expect(book({ ...gardenStay(0, 18, 21), data })).rejects.toThrow(/booking_stay_check/);
    }
    await expect(
      book({ ...gardenStay(0, 18, 21), data: { depositAmount: 300000, refundDays: null } }),
    ).rejects.toThrow(/booking_stay_check/);
    const id = await book(gardenStay(0, 18, 21));
    for (const data of [{ refundDays: 0 }, { checkInMinute: 900 }, { checkOutMinute: 600 }]) {
      await expect(db.booking.update({ where: { id }, data })).rejects.toThrow(
        /booking_rental_fixed/,
      );
    }
    await db.booking.update({ where: { id }, data: { notes: 'Late arrival' } });
  });

  it('cannot hold a room out of use', async () => {
    await db.$transaction(async (tx) => {
      const { id } = await tx.rentalOutage.create({
        data: {
          organizationId: orgA,
          serviceId: garden,
          unitCount: 1,
          startsAt: night(18),
          endsAt: night(20),
        },
      });
      // As the rentals code writes it, without saying whose unit it is.
      await tx.$executeRaw`
        INSERT INTO rental_hold (id, "organizationId", "serviceId", "outageId", "unitId", period)
        VALUES (${randomUUID()}::uuid, ${orgA}::uuid, ${garden}::uuid, ${id}::uuid,
          ${gardenRooms[0]}::uuid,
          tstzrange(${night(18)}::timestamptz, ${night(20)}::timestamptz, '[)'))`;
    });
    await expect(book(gardenStay(0, 19, 21))).rejects.toThrow(/rental_hold_no_overlap/);
    await book(gardenStay(0, 20, 21));
  });
});

describe('an entire house', () => {
  it('closes its rooms when booked, and is closed by any of them', async () => {
    await book(wholeHouse(10, 12));
    await expect(
      book({ service: queen, units: [[queenRoom, queen]], from: 11, to: 13 }),
    ).rejects.toThrow(/rental_hold_no_overlap/);
    await book({ service: queen, units: [[queenRoom, queen]], from: 12, to: 14 });
    await expect(book(wholeHouse(13, 15))).rejects.toThrow(/rental_hold_no_overlap/);
    // The other rooms stay open.
    await book({ service: family, units: [[familyRooms[0], family]], from: 12, to: 14 });
  });

  it('lets one of the house and a room racing for the same night win', async () => {
    const results = await Promise.allSettled([
      book(wholeHouse(10, 12), 0.3),
      db.$executeRaw`SELECT pg_sleep(0.1)`.then(() =>
        book({ service: queen, units: [[queenRoom, queen]], from: 11, to: 12 }),
      ),
    ]);
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected']);
  });

  it('holds every room of the house, and only those', async () => {
    const all = wholeHouse(10, 12);
    await expect(book({ ...all, units: all.units.slice(0, 2) })).rejects.toThrow(
      /does not hold every room/,
    );
    await expect(book({ ...all, units: [...all.units, [gardenRooms[0], garden]] })).rejects.toThrow(
      /is not a room of/,
    );
    // Not the other way round, nor between rooms.
    await expect(
      book({ service: queen, units: [[familyRooms[0], family]], from: 10, to: 12 }),
    ).rejects.toThrow(/is not a room of/);
    // A unit filed under a service it is not of.
    await expect(
      book({ service: garden, units: [[queenRoom, garden]], from: 10, to: 12 }),
    ).rejects.toThrow(/foreign key/i);
  });

  it('frees its rooms when cancelled', async () => {
    const id = await book(wholeHouse(10, 12));
    await db.booking.update({ where: { id }, data: { status: 'CANCELLED' } });
    await book({ service: queen, units: [[queenRoom, queen]], from: 10, to: 12 });
  });

  it('keeps the same rooms while it has a booking to come', async () => {
    const add = () =>
      db.houseRoom.create({
        data: { roomServiceId: loft, houseServiceId: house, organizationId: orgA },
      });
    const remove = (roomServiceId: string) => db.houseRoom.delete({ where: { roomServiceId } });
    const addUnit = () =>
      db.rentalUnit.create({ data: { organizationId: orgA, serviceId: queen, number: 2 } });

    const id = await book(wholeHouse(10, 12));
    await expect(add()).rejects.toThrow(/house_room_allowed/);
    await expect(remove(queen)).rejects.toThrow(/house_room_allowed/);
    await expect(addUnit()).rejects.toThrow(/rental_unit_house_free/);

    await db.booking.update({ where: { id }, data: { status: 'CANCELLED' } });
    await add();
    await remove(loft);
    const { id: unit } = await addUnit();
    await db.rentalUnit.delete({ where: { id: unit } });
  });

  it('does not miss a room added while it is being booked', async () => {
    const results = await Promise.allSettled([
      book(wholeHouse(10, 12), 0.3),
      db.$executeRaw`SELECT pg_sleep(0.1)`.then(() =>
        db.rentalUnit.create({ data: { organizationId: orgA, serviceId: queen, number: 2 } }),
      ),
    ]);
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected']);
  });

  it('sees a room being added even by a booking that did not lock the house', async () => {
    const results = await Promise.allSettled([
      db.$transaction(async (tx) => {
        await tx.rentalUnit.create({ data: { organizationId: orgA, serviceId: queen, number: 3 } });
        await tx.$executeRaw`SELECT pg_sleep(0.4)`;
      }),
      db.$executeRaw`SELECT pg_sleep(0.1)`.then(() => book(wholeHouse(10, 12), 0, false)),
    ]);
    await db.rentalUnit.deleteMany({ where: { serviceId: queen, number: 3 } });
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected']);
  });

  it('refuses a room added to a room type while that type joins the house', async () => {
    const results = await Promise.allSettled([
      db.$transaction(async (tx) => {
        await tx.houseRoom.create({
          data: { roomServiceId: loft, houseServiceId: house, organizationId: orgA },
        });
        await tx.$executeRaw`SELECT pg_sleep(0.3)`;
      }),
      db.$executeRaw`SELECT pg_sleep(0.1)`.then(() =>
        db.rentalUnit.create({ data: { organizationId: orgA, serviceId: loft, number: 1 } }),
      ),
    ]);
    await db.houseRoom.deleteMany({ where: { roomServiceId: loft } });
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected']);
  });

  it('has no unit of its own, and no unit moves to another service', async () => {
    await expect(
      db.rentalUnit.create({ data: { organizationId: orgA, serviceId: house, number: 1 } }),
    ).rejects.toThrow(/not a unit of its own/);
    // The Garden room has units, so it can't become a house.
    await expect(
      db.houseRoom.create({
        data: { roomServiceId: loft, houseServiceId: garden, organizationId: orgA },
      }),
    ).rejects.toThrow(/still has a unit of its own/);
    await expect(
      db.rentalUnit.update({ where: { id: gardenRooms[0] }, data: { serviceId: queen } }),
    ).rejects.toThrow(/rental_unit_service_fixed/);
  });

  it('does not get a removed room back while it is booked', async () => {
    const unit = await db.rentalUnit.create({
      data: { organizationId: orgA, serviceId: queen, number: 4 },
    });
    const back = (removedAt: Date | null) =>
      db.rentalUnit.update({ where: { id: unit.id }, data: { removedAt } });
    await back(new Date());
    const id = await book(wholeHouse(10, 12));
    await expect(back(null)).rejects.toThrow(/rental_unit_house_free/);
    await db.booking.update({ where: { id }, data: { status: 'CANCELLED' } });
    await back(null);
    await db.rentalUnit.delete({ where: { id: unit.id } });
  });

  it('leaves a past booking editable after its rooms change', async () => {
    const past = { rentalStartsAt: new Date('2026-01-10T00:00:00+08:00') };
    const ends = new Date('2026-01-12T00:00:00+08:00');
    const id = await db.$transaction(async (tx) => {
      const booking = await insertStay(tx, {
        ...wholeHouse(10, 12),
        data: { ...past, rentalEndsAt: ends },
      });
      for (const [unit, service] of wholeHouse(10, 12).units) {
        await tx.$executeRaw`
          INSERT INTO rental_hold (id, "organizationId", "serviceId", "unitServiceId", "bookingId",
            "unitId", period)
          VALUES (${randomUUID()}::uuid, ${orgA}::uuid, ${house}::uuid, ${service}::uuid,
            ${booking}::uuid, ${unit}::uuid,
            tstzrange(${past.rentalStartsAt}::timestamptz, ${ends}::timestamptz, '[)'))`;
      }
      return booking;
    });
    const { id: unit } = await db.rentalUnit.create({
      data: { organizationId: orgA, serviceId: queen, number: 5 },
    });
    await db.booking.update({ where: { id }, data: { notes: 'Left a charger' } });
    await db.booking.update({ where: { id }, data: { status: 'COMPLETED' } });
    await db.rentalUnit.delete({ where: { id: unit } });
  });

  it('is deleted with its business, rooms and seasons', async () => {
    const org = randomUUID();
    const [h, r] = [randomUUID(), randomUUID()];
    await db.organization.create({ data: { id: org, name: 'Gone', timezone: 'Asia/Manila' } });
    await db.service.createMany({
      data: [
        { ...stay, id: h, organizationId: org, name: 'House' },
        { ...stay, id: r, organizationId: org, name: 'Room' },
      ],
    });
    await db.houseRoom.create({
      data: { roomServiceId: r, houseServiceId: h, organizationId: org },
    });
    await db.rentalUnit.create({ data: { organizationId: org, serviceId: r, number: 1 } });
    await db.serviceSeason.create({
      data: {
        organizationId: org,
        serviceId: r,
        name: 'Peak',
        nightlyPrice: 1,
        firstNight: date('2027-01-04'),
        lastNight: date('2027-01-05'),
      },
    });
    await db.organization.delete({ where: { id: org } });
    expect(await db.houseRoom.count({ where: { organizationId: org } })).toBe(0);
  });

  it('is one level deep, of accommodation, within one business', async () => {
    const link = (roomServiceId: string, houseServiceId: string) =>
      db.houseRoom.create({ data: { roomServiceId, houseServiceId, organizationId: orgA } });
    await expect(link(house, house)).rejects.toThrow(/cannot be a room/);
    await expect(link(house, garden)).rejects.toThrow(/cannot be a room/);
    await expect(link(loft, queen)).rejects.toThrow(/cannot be a room/);
    await expect(link(kayaks, house)).rejects.toThrow(/cannot be a room/);
    await expect(link(queen, loft)).rejects.toThrow(/Unique constraint|house_room_pkey/);
    await expect(link(foreign, house)).rejects.toThrow(/foreign key/i);
  });
});
