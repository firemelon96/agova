import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@agova/db';
import { priceRental, type RentalService } from '@agova/booking';
import {
  SCHEDULE_AHEAD_MAX_DAYS,
  type BookingDetail,
  type RentalAvailability,
  type RentalDays,
  type RentalPeriodUnit,
  type createRentalBookingRequestSchema,
  type rentalDaysQuerySchema,
  type rentalAvailabilityQuerySchema,
} from '@agova/validation';
import type { z } from 'zod';
import { rentalReturn } from '@agova/booking';
import { NOT_A_RENTAL } from '../catalog/rentals';
import { datesBetween, fromLocal, LocalTimeError, toLocal } from '../departures/local-time';
import { isDateOpen } from '../departures/open-dates';
import { DomainError } from '../http';
import {
  isUniqueViolation,
  loadDetail,
  newReference,
  type BookingOrganization,
  type Tx,
} from './bookings';

// Rental bookings (ADR-0021): a booking holds some of a rental's hidden numbered units for its
// period. Allocation runs in one transaction: lock the rental's service row FOR NO KEY UPDATE,
// pick the lowest-numbered units with no overlapping hold, insert the booking and its holds. The
// lock makes concurrent bookings of one rental choose one after another; the exclusion
// constraint `rental_hold_no_overlap` is the backstop, and its violation (SQLSTATE 23P01) is
// answered as "taken". Periods are local to the organization's timezone and stored as UTC.

export type CreateRentalBookingInput = z.output<typeof createRentalBookingRequestSchema>;
export type RentalAvailabilityInput = z.output<typeof rentalAvailabilityQuerySchema>;

const RENTAL_NOT_FOUND = 'Rental not found';
export const RENTAL_PICKUP_PASSED = 'This pick-up time has passed. Pick a later time.';
export const RENTAL_TOO_FAR_AHEAD = `Pick a date within ${SCHEDULE_AHEAD_MAX_DAYS} days.`;
export const RENTAL_DATE_CLOSED =
  'The rental is closed for pick-ups on this date. Please choose another date.';
export const RENTAL_TAKEN =
  'Another booking has just taken these items. Check what is free and try again.';
export const RENTAL_ARCHIVED = 'This service is archived. Publish it again to book it.';

/** Why a rental booking can't have the items it asks for. */
export function rentalFreeMessage(free: number, wanted: number): string {
  if (free === 0) return 'None are free for the whole time. Pick another time.';
  return `Only ${free} ${free === 1 ? 'is' : 'are'} free for the whole time, fewer than the ${wanted} asked for.`;
}

/** A local date and a minute after its midnight (up to 1440, the next midnight) as UTC. */
function localInstant(date: string, minute: number, timeZone: string): Date {
  const days = Math.floor(minute / 1440);
  const rest = minute % 1440;
  const day = new Date(`${date}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + days);
  const time = `${String(Math.floor(rest / 60)).padStart(2, '0')}:${String(rest % 60).padStart(2, '0')}`;
  try {
    return fromLocal(day.toISOString().slice(0, 10), time, timeZone);
  } catch (err) {
    if (err instanceof LocalTimeError) throw new DomainError('BAD_REQUEST', err.message);
    throw err;
  }
}

export interface RentalPeriod {
  startsAt: Date;
  endsAt: Date;
  /** Pick-up, in minutes after local midnight. */
  startMinute: number;
  returnDate: string;
  returnTime: string;
}

/**
 * The period a rental booking holds (decision 6): from the pick-up to the return, an hour rental
 * `length` hours later the same day, a day rental at its pick-up time `length` days later.
 */
export function rentalPeriod(
  date: string,
  startTime: string,
  unit: RentalPeriodUnit,
  length: number,
  timeZone: string,
): RentalPeriod {
  const [h = 0, m = 0] = startTime.split(':').map(Number);
  const startMinute = h * 60 + m;
  const back = rentalReturn(date, startMinute, unit, length);
  const startsAt = localInstant(date, startMinute, timeZone);
  const endsAt = localInstant(back.date, back.minute, timeZone);
  const local = toLocal(endsAt, timeZone);
  return { startsAt, endsAt, startMinute, returnDate: local.date, returnTime: local.time };
}

/** Locks a rental's service row, as every path that writes its units or holds does first. */
export async function lockRentalService(
  tx: Tx,
  organizationId: string,
  serviceId: string,
): Promise<boolean> {
  const locked = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM service
    WHERE id = ${serviceId}::uuid AND "organizationId" = ${organizationId}::uuid
    FOR NO KEY UPDATE`;
  return locked.length > 0;
}

/** The rental's units not removed and with no hold overlapping [from, to), lowest number first. */
async function freeUnits(
  db: Tx | PrismaClient,
  organizationId: string,
  serviceId: string,
  from: Date,
  to: Date,
  limit: number,
): Promise<string[]> {
  const rows = await db.$queryRaw<{ id: string }[]>`
    SELECT u.id FROM rental_unit u
    WHERE u."organizationId" = ${organizationId}::uuid AND u."serviceId" = ${serviceId}::uuid
      AND u."removedAt" IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM rental_hold h
        WHERE h."unitId" = u.id AND h.period && tstzrange(${from}, ${to}, '[)'))
    ORDER BY u.number
    LIMIT ${limit}`;
  return rows.map((row) => row.id);
}

async function countFree(
  db: PrismaClient,
  organizationId: string,
  serviceId: string,
  from: Date,
  to: Date,
): Promise<number> {
  const [row] = await db.$queryRaw<{ n: number }[]>`
    SELECT count(*)::int AS n FROM rental_unit u
    WHERE u."organizationId" = ${organizationId}::uuid AND u."serviceId" = ${serviceId}::uuid
      AND u."removedAt" IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM rental_hold h
        WHERE h."unitId" = u.id AND h.period && tstzrange(${from}, ${to}, '[)'))`;
  return row?.n ?? 0;
}

/** Whether `err` is the exclusion constraint refusing an overlapping hold (SQLSTATE 23P01). */
export function isOverlapViolation(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const message = err instanceof Error ? err.message : '';
  const text = `${message} ${JSON.stringify(err)}`;
  return text.includes('23P01') || text.includes('rental_hold_no_overlap');
}

/**
 * How many of a rental's items are free for a period (RentalNewBooking board): for the whole of
 * it, the most one booking can take, and for each local day's part of it. A read only: the
 * booking itself checks again under the lock.
 */
export async function rentalAvailability(
  db: PrismaClient,
  organization: BookingOrganization,
  serviceId: string,
  query: RentalAvailabilityInput,
): Promise<RentalAvailability> {
  const service = await db.service.findFirst({
    where: { id: serviceId, organizationId: organization.id },
    select: { kind: true },
  });
  if (!service) throw new DomainError('NOT_FOUND', RENTAL_NOT_FOUND);
  if (service.kind !== 'RENTAL') throw new DomainError('BAD_REQUEST', NOT_A_RENTAL);
  const period = rentalPeriod(
    query.date,
    query.startTime,
    query.unit,
    query.length,
    organization.timezone,
  );
  const itemCount = await db.rentalUnit.count({
    where: { organizationId: organization.id, serviceId, removedAt: null },
  });
  const free = await countFree(db, organization.id, serviceId, period.startsAt, period.endsAt);
  const days: RentalAvailability['days'] = [];
  for (const date of datesBetween(query.date, period.returnDate)) {
    const dayStart = localInstant(date, 0, organization.timezone);
    const dayEnd = localInstant(date, 1440, organization.timezone);
    const from = dayStart > period.startsAt ? dayStart : period.startsAt;
    const to = dayEnd < period.endsAt ? dayEnd : period.endsAt;
    // A return at midnight touches the next day for no time at all.
    if (to <= from) continue;
    days.push({ date, free: await countFree(db, organization.id, serviceId, from, to) });
  }
  return {
    startsAt: period.startsAt.toISOString(),
    endsAt: period.endsAt.toISOString(),
    returnDate: period.returnDate,
    returnTime: period.returnTime,
    itemCount,
    free,
    days,
  };
}

const RENTAL_SERVICE_SELECT = {
  kind: true,
  name: true,
  status: true,
  operatingWeekdays: true,
  defaultCapacity: true,
  guestsPerUnit: true,
  hourlyPrice: true,
  dailyPrice: true,
  minHours: true,
  minDays: true,
  opensAtMinute: true,
  closesAtMinute: true,
} as const;

async function insertRentalBooking(
  tx: Tx,
  organization: BookingOrganization,
  actorId: string,
  input: CreateRentalBookingInput,
  period: RentalPeriod,
): Promise<BookingDetail> {
  if (!(await lockRentalService(tx, organization.id, input.serviceId))) {
    throw new DomainError('NOT_FOUND', RENTAL_NOT_FOUND);
  }
  const service = await tx.service.findUniqueOrThrow({
    where: { id: input.serviceId },
    select: RENTAL_SERVICE_SELECT,
  });
  if (service.kind !== 'RENTAL') throw new DomainError('BAD_REQUEST', NOT_A_RENTAL);
  if (service.status === 'ARCHIVED') throw new DomainError('CONFLICT', RENTAL_ARCHIVED);
  if (
    service.guestsPerUnit === null ||
    service.opensAtMinute === null ||
    service.closesAtMinute === null
  ) {
    throw new Error('A rental without its settings (service_rental_check)');
  }
  const config: RentalService = {
    name: service.name,
    itemCount: service.defaultCapacity,
    guestsPerUnit: service.guestsPerUnit,
    hourlyPrice: service.hourlyPrice,
    dailyPrice: service.dailyPrice,
    minHours: service.minHours,
    minDays: service.minDays,
    opensAtMinute: service.opensAtMinute,
    closesAtMinute: service.closesAtMinute,
  };
  const now = new Date();
  if (period.startsAt <= now) throw new DomainError('CONFLICT', RENTAL_PICKUP_PASSED);
  if (period.startsAt.getTime() > now.getTime() + SCHEDULE_AHEAD_MAX_DAYS * 86_400_000) {
    throw new DomainError('BAD_REQUEST', RENTAL_TOO_FAR_AHEAD);
  }
  const priced = priceRental(
    config,
    {
      unit: input.unit,
      length: input.length,
      count: input.count,
      guests: input.guests,
      startMinute: period.startMinute,
    },
    input.priceOverride,
  );
  if (!priced.ok) throw new DomainError('BAD_REQUEST', priced.message);
  // No pick-ups on a closed date; a rental may run across or end on one (ADR-0021 decision 5,
  // owner decision 2026-12-23). Checked under the lock, as closing a date takes it too.
  const open = await isDateOpen(
    tx,
    organization.id,
    { id: input.serviceId, kind: 'RENTAL', operatingWeekdays: service.operatingWeekdays },
    period.startsAt,
    organization.timezone,
  );
  if (!open) throw new DomainError('CONFLICT', RENTAL_DATE_CLOSED);

  const units = await freeUnits(
    tx,
    organization.id,
    input.serviceId,
    period.startsAt,
    period.endsAt,
    input.count,
  );
  if (units.length < input.count) {
    throw new DomainError('CONFLICT', rentalFreeMessage(units.length, input.count));
  }
  const { price } = priced;
  const booking = await tx.booking.create({
    data: {
      organizationId: organization.id,
      rentalServiceId: input.serviceId,
      rentalStartsAt: period.startsAt,
      rentalEndsAt: period.endsAt,
      rentalUnitCount: input.count,
      rentalPeriodUnit: input.unit,
      idempotencyKey: input.idempotencyKey,
      reference: newReference(),
      // Staff bookings are confirmed at once and take no deposit, as for tours (ADR-0005; owner
      // decision 2026-12-23).
      status: 'CONFIRMED',
      depositAmount: null,
      adults: input.guests,
      seatsHeld: input.guests,
      source: input.source,
      sourceNote: input.sourceNote,
      guestName: input.guest.name,
      guestPhone: input.guest.phone,
      guestEmail: input.guest.email ?? null,
      notes: input.notes,
      currency: organization.currency,
      priceLines: price.lines,
      serviceName: price.serviceName,
      listPriceAmount: price.listPriceAmount,
      priceAmount: price.priceAmount,
      includedFeesAmount: price.includedFeesAmount,
      payOnDayAmount: price.payOnDayAmount,
      totalAmount: price.totalAmount,
      overrideReason: price.overrideReason,
      createdById: actorId,
      statusChanges: {
        create: { fromStatus: null, toStatus: 'CONFIRMED', changedById: actorId },
      },
    },
    select: { id: true },
  });
  const holdIds = units.map(() => randomUUID());
  await tx.$executeRaw`
    INSERT INTO rental_hold (id, "organizationId", "serviceId", "bookingId", "unitId", period)
    SELECT h.id, ${organization.id}::uuid, ${input.serviceId}::uuid, ${booking.id}::uuid, h.unit,
      tstzrange(${period.startsAt}, ${period.endsAt}, '[)')
    FROM unnest(${holdIds}::uuid[], ${units}::uuid[]) AS h(id, unit)`;
  return loadDetail(tx, organization, booking.id);
}

/**
 * Creates a staff booking of a rental's items for a period (ADR-0021): confirmed when saved,
 * priced from the rental as it is now (packages/booking) and kept at that price. A request
 * repeating an idempotency key gets the booking that key already made (`replayed: true`); a
 * repeated key with a different request is refused (409).
 */
export async function createRentalBooking(
  db: PrismaClient,
  organization: BookingOrganization,
  actorId: string,
  input: CreateRentalBookingInput,
): Promise<{ booking: BookingDetail; replayed: boolean }> {
  const period = rentalPeriod(
    input.date,
    input.startTime,
    input.unit,
    input.length,
    organization.timezone,
  );
  const replay = async () => {
    const existing = await db.booking.findUnique({
      where: {
        organizationId_idempotencyKey: {
          organizationId: organization.id,
          idempotencyKey: input.idempotencyKey,
        },
      },
      select: {
        id: true,
        rentalServiceId: true,
        rentalStartsAt: true,
        rentalEndsAt: true,
        rentalUnitCount: true,
        rentalPeriodUnit: true,
        adults: true,
        source: true,
        sourceNote: true,
        guestName: true,
        guestPhone: true,
        guestEmail: true,
        notes: true,
        priceAmount: true,
        overrideReason: true,
      },
    });
    if (!existing) return null;
    const override = input.priceOverride;
    if (
      existing.rentalServiceId !== input.serviceId ||
      existing.rentalStartsAt?.getTime() !== period.startsAt.getTime() ||
      existing.rentalEndsAt?.getTime() !== period.endsAt.getTime() ||
      existing.rentalUnitCount !== input.count ||
      existing.rentalPeriodUnit !== input.unit ||
      existing.adults !== input.guests ||
      existing.source !== input.source ||
      existing.sourceNote !== input.sourceNote ||
      existing.guestName !== input.guest.name ||
      existing.guestPhone !== input.guest.phone ||
      existing.guestEmail !== (input.guest.email ?? null) ||
      existing.notes !== input.notes ||
      existing.overrideReason !== (override?.reason ?? null) ||
      (override !== undefined && existing.priceAmount !== override.amount)
    ) {
      throw new DomainError(
        'CONFLICT',
        'This idempotency key was already used for another booking.',
      );
    }
    return { booking: await loadDetail(db, organization, existing.id), replayed: true };
  };
  const earlier = await replay();
  if (earlier) return earlier;

  for (let attempt = 1; ; attempt++) {
    try {
      const booking = await db.$transaction((tx) =>
        insertRentalBooking(tx, organization, actorId, input, period),
      );
      return { booking, replayed: false };
    } catch (err) {
      // The same key may have booked meanwhile: its booking is the answer.
      const made = await replay();
      if (made) return made;
      if (attempt < 3 && isUniqueViolation(err, 'reference')) continue;
      // Every path locks the rental first, so this is the database's backstop speaking.
      if (isOverlapViolation(err)) throw new DomainError('CONFLICT', RENTAL_TAKEN);
      throw err;
    }
  }
}

/** The most intervals open at once (half-open: one ending as another starts is not both). */
function busiest(intervals: { from: number; to: number }[]): number {
  const events = intervals.flatMap((i) => [
    { at: i.from, step: 1 },
    { at: i.to, step: -1 },
  ]);
  events.sort((a, b) => a.at - b.at || a.step - b.step);
  let open = 0;
  let most = 0;
  for (const e of events) {
    open += e.step;
    most = Math.max(most, open);
  }
  return most;
}

/**
 * Each rental's items day by day from `from` to `to` (ADR-0021 task 8): the fewest free at any
 * moment that day, the items held at some point that day, and whether the day is closed for
 * pick-ups. Archived rentals are left out. Holds exist only for pending and confirmed bookings,
 * and completed ones, so cancelled and expired bookings free their items here too.
 */
export async function rentalDays(
  db: PrismaClient,
  organization: BookingOrganization,
  query: z.output<typeof rentalDaysQuerySchema>,
): Promise<RentalDays[]> {
  const services = await db.service.findMany({
    where: {
      organizationId: organization.id,
      kind: 'RENTAL',
      status: { not: 'ARCHIVED' },
      ...(query.serviceId ? { id: query.serviceId } : {}),
    },
    select: {
      id: true,
      name: true,
      guestsPerUnit: true,
      hourlyPrice: true,
      dailyPrice: true,
    },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
  });
  if (services.length === 0) return [];
  const ids = services.map((s) => s.id);
  const dates = datesBetween(query.from, query.to);
  const rangeStart = localInstant(query.from, 0, organization.timezone);
  const rangeEnd = localInstant(query.to, 1440, organization.timezone);
  const [units, holds, closed] = await Promise.all([
    db.rentalUnit.groupBy({
      by: ['serviceId'],
      where: { organizationId: organization.id, serviceId: { in: ids }, removedAt: null },
      _count: { _all: true },
    }),
    db.$queryRaw<{ serviceId: string; unitId: string; startsAt: Date; endsAt: Date }[]>`
      SELECT h."serviceId", h."unitId", lower(h.period) AS "startsAt", upper(h.period) AS "endsAt"
      FROM rental_hold h
      WHERE h."organizationId" = ${organization.id}::uuid
        AND h."serviceId" = ANY(${ids}::uuid[])
        AND h.period && tstzrange(${rangeStart}, ${rangeEnd}, '[)')`,
    db.serviceClosedDate.findMany({
      where: {
        organizationId: organization.id,
        serviceId: { in: ids },
        date: { gte: new Date(`${query.from}T00:00:00Z`), lte: new Date(`${query.to}T00:00:00Z`) },
      },
      select: { serviceId: true, date: true },
    }),
  ]);
  const itemCounts = new Map(units.map((u) => [u.serviceId, u._count._all]));
  const closedSet = new Set(
    closed.map((c) => `${c.serviceId}|${c.date.toISOString().slice(0, 10)}`),
  );
  const windows = dates.map((date) => ({
    date,
    from: localInstant(date, 0, organization.timezone).getTime(),
    to: localInstant(date, 1440, organization.timezone).getTime(),
  }));
  return services.map((service) => {
    const itemCount = itemCounts.get(service.id) ?? 0;
    const own = holds.filter((h) => h.serviceId === service.id);
    return {
      serviceId: service.id,
      name: service.name,
      itemCount,
      guestsPerUnit: service.guestsPerUnit ?? 1,
      hourlyPrice: service.hourlyPrice,
      dailyPrice: service.dailyPrice,
      days: windows.map((w) => {
        const inDay = own
          .map((h) => ({
            unitId: h.unitId,
            from: Math.max(h.startsAt.getTime(), w.from),
            to: Math.min(h.endsAt.getTime(), w.to),
          }))
          .filter((i) => i.to > i.from);
        return {
          date: w.date,
          free: Math.max(0, itemCount - busiest(inDay)),
          out: new Set(inDay.map((i) => i.unitId)).size,
          closed: closedSet.has(`${service.id}|${w.date}`),
        };
      }),
    };
  });
}
