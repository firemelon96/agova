import { randomInt, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { config } from 'dotenv';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDbClient } from '../src/index';

// The database rules rentals rest on (ADR-0021), against a real PostgreSQL: a unit is never held
// twice at overlapping times; a pending or confirmed rental booking holds exactly its units, for
// exactly its period, which never changes; holds stay within one rental and one organization.
// The API checks the same rules first; these prove the database refuses what slips past it.
config({ path: fileURLToPath(new URL('../../../.env', import.meta.url)), quiet: true });

const databaseUrl = process.env['DATABASE_URL'];
if (!databaseUrl) {
  throw new Error('DATABASE_URL is required for database integration tests.');
}

const db = createDbClient(databaseUrl);
type Tx = Parameters<Parameters<typeof db.$transaction>[0]>[0];

const orgA = randomUUID();
const orgB = randomUUID();
const kayaks = randomUUID();
const scooters = randomUUID();
const tour = randomUUID();
const kayak = [randomUUID(), randomUUID(), randomUUID()] as const;
const scooter = randomUUID();

/** Tue 15 Jan 2030 in Manila, at hh:mm: ahead, so its holds are for rentals still to come. */
const at = (time: string) => new Date(`2030-01-15T${time}:00+08:00`);

const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
/** A booking reference: eight characters without 0, 1, I or O. */
const reference = () =>
  Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');

const rental = {
  kind: 'RENTAL' as const,
  joinerEnabled: false,
  guestsPerUnit: 2,
  opensAtMinute: 7 * 60,
  closesAtMinute: 17 * 60,
  rentalPlace: 'Beach hut',
};

interface Rent {
  units: readonly string[];
  from: string;
  to: string;
  service?: string;
  status?: 'PENDING' | 'CONFIRMED';
  /** How many the booking says; the units' number by default. */
  count?: number;
  /** A hold's own period, when it should differ from the booking's. */
  holdTo?: string;
  holdOrganizationId?: string;
  holdService?: string;
}

async function insertBooking(tx: Tx, r: Rent): Promise<string> {
  const id = randomUUID();
  await tx.booking.create({
    data: {
      id,
      organizationId: orgA,
      idempotencyKey: randomUUID(),
      reference: reference(),
      status: r.status ?? 'CONFIRMED',
      holdExpiresAt: r.status === 'PENDING' ? new Date(Date.now() + 15 * 60000) : null,
      adults: 1,
      seatsHeld: 1,
      source: 'WALK_IN',
      guestName: 'Liza Cruz',
      guestPhone: '+639170000000',
      currency: 'PHP',
      priceLines: [],
      serviceName: 'Kayak',
      listPriceAmount: 40000,
      priceAmount: 40000,
      includedFeesAmount: 0,
      payOnDayAmount: 0,
      totalAmount: 40000,
      rentalServiceId: r.service ?? kayaks,
      rentalStartsAt: at(r.from),
      rentalEndsAt: at(r.to),
      rentalUnitCount: r.count ?? r.units.length,
      rentalPeriodUnit: 'HOUR',
    },
  });
  return id;
}

async function insertHold(
  tx: Tx | typeof db,
  bookingId: string,
  unitId: string,
  r: Pick<Rent, 'from' | 'to' | 'holdTo' | 'holdOrganizationId' | 'holdService' | 'service'>,
): Promise<void> {
  await tx.$executeRaw`
    INSERT INTO rental_hold (id, "organizationId", "serviceId", "bookingId", "unitId", period)
    VALUES (${randomUUID()}::uuid, ${r.holdOrganizationId ?? orgA}::uuid,
      ${r.holdService ?? r.service ?? kayaks}::uuid, ${bookingId}::uuid, ${unitId}::uuid,
      tstzrange(${at(r.from)}::timestamptz, ${at(r.holdTo ?? r.to)}::timestamptz, '[)'))`;
}

/** A rental booking and its holds, written together as the API does. */
async function rent(r: Rent): Promise<string> {
  return db.$transaction(async (tx) => {
    const id = await insertBooking(tx, r);
    for (const unit of r.units) await insertHold(tx, id, unit, r);
    return id;
  });
}

async function holdsOf(bookingId: string): Promise<number> {
  const rows = await db.$queryRaw<{ n: number }[]>`
    SELECT count(*)::int AS n FROM rental_hold WHERE "bookingId" = ${bookingId}::uuid`;
  return rows[0]?.n ?? 0;
}

beforeAll(async () => {
  await db.organization.createMany({
    data: [
      { id: orgA, name: 'Rentals A', timezone: 'Asia/Manila' },
      { id: orgB, name: 'Rentals B', timezone: 'Asia/Manila' },
    ],
  });
  await db.service.createMany({
    data: [
      {
        ...rental,
        id: kayaks,
        organizationId: orgA,
        name: 'Kayak',
        defaultCapacity: 3,
        hourlyPrice: 20000,
        minHours: 2,
        dailyPrice: 90000,
        minDays: 1,
        durationMinutes: 120,
      },
      {
        ...rental,
        id: scooters,
        organizationId: orgA,
        name: 'Scooter',
        defaultCapacity: 1,
        dailyPrice: 50000,
        minDays: 1,
        durationMinutes: 1440,
      },
      {
        id: tour,
        organizationId: orgA,
        name: 'Island hopping',
        durationMinutes: 480,
        defaultCapacity: 10,
        adultPrice: 150000,
      },
    ],
  });
  await db.rentalUnit.createMany({
    data: [
      ...kayak.map((id, i) => ({ id, organizationId: orgA, serviceId: kayaks, number: i + 1 })),
      { id: scooter, organizationId: orgA, serviceId: scooters, number: 1 },
    ],
  });
});

afterAll(async () => {
  const orgs = [orgA, orgB];
  await db.booking.deleteMany({ where: { organizationId: { in: orgs } } });
  await db.organization.deleteMany({ where: { id: { in: orgs } } });
  await db.$disconnect();
});

describe('rental services', () => {
  it('refuses a rental without its settings, or with a tour price', async () => {
    const base = {
      ...rental,
      organizationId: orgA,
      name: 'Bad',
      defaultCapacity: 3,
      dailyPrice: 90000,
      minDays: 1,
      durationMinutes: 1440,
    };
    await expect(db.service.create({ data: { ...base, rentalPlace: null } })).rejects.toThrow(
      /service_rental_check/,
    );
    await expect(
      db.service.create({ data: { ...base, opensAtMinute: 7 * 60 + 15 } }),
    ).rejects.toThrow(/service_rental_check/);
    await expect(db.service.create({ data: { ...base, adultPrice: 100 } })).rejects.toThrow(
      /service_rental_check/,
    );
    await expect(
      db.service.create({ data: { ...base, dailyPrice: null, minDays: null } }),
    ).rejects.toThrow(/service_rental_check/);
  });

  it('refuses rental settings on a tour, and a transfer without its route', async () => {
    const data = {
      organizationId: orgA,
      name: 'Tour',
      durationMinutes: 60,
      defaultCapacity: 10,
      adultPrice: 100,
    };
    await expect(db.service.create({ data: { ...data, guestsPerUnit: 2 } })).rejects.toThrow(
      /service_rental_check/,
    );
    await expect(db.service.create({ data: { ...data, kind: 'TRANSFER' } })).rejects.toThrow(
      /service_route_check/,
    );
  });

  it('never turns a service into a rental, or a rental into something else', async () => {
    await expect(
      db.service.update({ where: { id: tour }, data: { kind: 'RENTAL' } }),
    ).rejects.toThrow(/service_rental_kind_fixed/);
    await expect(
      db.service.update({ where: { id: kayaks }, data: { kind: 'TOUR' } }),
    ).rejects.toThrow(/service_rental_kind_fixed/);
  });

  it('keeps units and departures to their kind', async () => {
    await expect(
      db.rentalUnit.create({ data: { organizationId: orgA, serviceId: tour, number: 1 } }),
    ).rejects.toThrow(/rental_kind_matches/);
    await expect(
      db.departure.create({
        data: { organizationId: orgA, serviceId: kayaks, startsAt: at('09:00'), capacity: 3 },
      }),
    ).rejects.toThrow(/rental_kind_matches/);
  });
});

describe('rental bookings and holds', () => {
  it('refuses a booking with neither a departure nor a rental period', async () => {
    await expect(
      db.$executeRaw`
        INSERT INTO booking (id, "organizationId", "idempotencyKey", reference, status, adults,
          "seatsHeld", source, "guestName", "guestPhone", currency, "priceLines", "serviceName",
          "listPriceAmount", "priceAmount", "includedFeesAmount", "payOnDayAmount", "totalAmount",
          "updatedAt")
        VALUES (${randomUUID()}::uuid, ${orgA}::uuid, ${randomUUID()}::uuid, ${reference()},
          'CONFIRMED', 1, 1, 'WALK_IN', 'Liza', '+639170000000', 'PHP', '[]', 'Kayak', 1, 1, 0, 0,
          1, now())`,
    ).rejects.toThrow(/booking_item_check/);
  });

  it("refuses a rental booking on a tour's service", async () => {
    await expect(
      rent({ service: tour, units: [], count: 1, from: '09:00', to: '11:00' }),
    ).rejects.toThrow(/rental_kind_matches/);
  });

  it('refuses a pending or confirmed booking that holds fewer units than it says', async () => {
    await expect(rent({ units: [kayak[2]], count: 2, from: '07:00', to: '09:00' })).rejects.toThrow(
      /rental_holds_complete/,
    );
    await expect(
      rent({ status: 'PENDING', units: [], count: 1, from: '07:00', to: '09:00' }),
    ).rejects.toThrow(/rental_holds_complete/);
  });

  it('holds a unit once at a time, and lets it go out again as it comes back', async () => {
    await rent({ units: [kayak[0]], from: '09:00', to: '13:00' });
    await expect(rent({ units: [kayak[0]], from: '10:00', to: '12:00' })).rejects.toThrow(
      /rental_hold_no_overlap/,
    );
    await rent({ units: [kayak[1]], from: '10:00', to: '12:00' });
    // Due back at 13:00, free at 13:00 (ADR-0021 decision 3).
    await rent({ units: [kayak[0]], from: '13:00', to: '15:00' });
  });

  it("refuses a hold that is not for exactly its booking's period", async () => {
    await expect(
      rent({ units: [kayak[2]], from: '07:00', to: '09:00', holdTo: '10:00' }),
    ).rejects.toThrow(/period differs/);
  });

  it("refuses a hold on another rental's unit or filed under another organization", async () => {
    const r = { from: '15:00', to: '17:00' };
    await expect(rent({ ...r, units: [scooter] })).rejects.toThrow(/foreign key/);
    await expect(rent({ ...r, units: [scooter], holdService: scooters })).rejects.toThrow(
      /foreign key/,
    );
    await expect(rent({ ...r, units: [kayak[2]], holdOrganizationId: orgB })).rejects.toThrow(
      /foreign key/,
    );
  });

  it("never changes a rental booking's period or count", async () => {
    const id = await rent({ units: [kayak[2]], from: '15:00', to: '16:00' });
    await expect(
      db.booking.update({ where: { id }, data: { rentalEndsAt: at('17:00') } }),
    ).rejects.toThrow(/booking_rental_fixed/);
    await expect(
      db.booking.update({ where: { id }, data: { rentalUnitCount: 2 } }),
    ).rejects.toThrow(/booking_rental_fixed/);
    // Its guest details still change.
    await db.booking.update({ where: { id }, data: { notes: 'Needs a child vest' } });
  });

  it('refuses a new hold on a removed unit, and removing a unit held for a rental to come', async () => {
    await db.rentalUnit.update({ where: { id: scooter }, data: { removedAt: new Date() } });
    try {
      await expect(
        rent({ service: scooters, units: [scooter], from: '08:00', to: '10:00' }),
      ).rejects.toThrow(/is removed/);
    } finally {
      await db.rentalUnit.update({ where: { id: scooter }, data: { removedAt: null } });
    }
    // Kayak 1 is held for a rental still to come.
    await expect(
      db.rentalUnit.update({ where: { id: kayak[0] }, data: { removedAt: new Date() } }),
    ).rejects.toThrow(/rental_unit_removable/);
  });

  it('frees the units when a booking is cancelled or expires, and keeps them when completed', async () => {
    const r = { service: scooters, units: [scooter], from: '11:00', to: '12:00' };
    const cancelled = await rent(r);
    await db.booking.update({ where: { id: cancelled }, data: { status: 'CANCELLED' } });
    expect(await holdsOf(cancelled)).toBe(0);
    await expect(insertHold(db, cancelled, scooter, r)).rejects.toThrow(/not pending or confirmed/);

    const expired = await rent({ ...r, status: 'PENDING' });
    await db.booking.update({ where: { id: expired }, data: { status: 'EXPIRED' } });
    expect(await holdsOf(expired)).toBe(0);
    // Back to confirmed (a late payment) only with its units held again.
    await expect(
      db.booking.update({ where: { id: expired }, data: { status: 'CONFIRMED' } }),
    ).rejects.toThrow(/rental_holds_complete/);

    const completed = await rent(r);
    await db.booking.update({ where: { id: completed }, data: { status: 'COMPLETED' } });
    expect(await holdsOf(completed)).toBe(1);
  });

  it('lets one of two bookings racing for the last unit win', async () => {
    const results = await Promise.allSettled([
      db.$transaction(async (tx) => {
        const id = await insertBooking(tx, {
          units: [scooter],
          service: scooters,
          from: '14:00',
          to: '16:00',
        });
        await insertHold(tx, id, scooter, { service: scooters, from: '14:00', to: '16:00' });
        await tx.$executeRaw`SELECT pg_sleep(0.3)`;
      }),
      db.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_sleep(0.1)`;
        const id = await insertBooking(tx, {
          units: [scooter],
          service: scooters,
          from: '15:00',
          to: '17:00',
        });
        await insertHold(tx, id, scooter, { service: scooters, from: '15:00', to: '17:00' });
      }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    const held = await db.$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n FROM rental_hold
      WHERE "unitId" = ${scooter}::uuid AND period && tstzrange(${at('14:00')}::timestamptz, ${at('17:00')}::timestamptz)`;
    expect(held[0]?.n).toBe(1);
  });

  it('keeps a rental that has bookings', async () => {
    await expect(db.service.delete({ where: { id: kayaks } })).rejects.toThrow();
  });
});
