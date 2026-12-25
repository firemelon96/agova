import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@agova/db';
import {
  RENTAL_OUTAGE_CLASH_BOOKINGS_MAX,
  SCHEDULE_AHEAD_MAX_DAYS,
  type createRentalOutageRequestSchema,
  type RentalOutage,
  type RentalOutageClash,
} from '@agova/validation';
import type { z } from 'zod';
import { NOT_A_RENTAL } from '../catalog/rentals';
import { startOfLocalDay, toLocal } from '../departures/local-time';
import { DomainError } from '../http';
import { isUniqueViolation, type Tx } from './bookings';
import {
  isOverlapViolation,
  lockRentalService,
  RENTAL_ARCHIVED,
  RENTAL_OUTAGE_SELECT,
  toRentalOutage,
} from './rentals';
import { fitHolds, heldSpans, type HeldSpan, type UnitHold } from './rental-units';

// Rental items out of use (ADR-0021 decisions 13-19). An outage holds hidden units as a booking
// does, so guests, staff and late deposits cannot book them, and `rental_hold_no_overlap` is the
// backstop. Every write locks the rental's service row first, as bookings do. Bookings in the way
// are never cancelled: the outage is refused, with the bookings (decision 14).

export interface OutageOrganization {
  id: string;
  timezone: string;
}

const RENTAL_NOT_FOUND = 'Rental not found';
export const OUTAGE_NOT_FOUND = 'These items are not out of use any more.';
export const RENTAL_OUTAGE_CLASH_MESSAGE =
  'Too few items are free for the whole time. Nothing was changed.';
export const OUTAGE_KEY_USED = 'This idempotency key was already used for other items.';
export const OUTAGE_DAY_PASSED = 'Pick today or a later day.';
export const OUTAGE_TOO_FAR_AHEAD = `Pick days within ${SCHEDULE_AHEAD_MAX_DAYS} days.`;
export const OUTAGE_BUSY = 'Bookings of this rental are changing right now. Please try again.';

export function tooManyOutMessage(items: number): string {
  return `This rental has ${items} ${items === 1 ? 'item' : 'items'}.`;
}

type CreateInput = z.output<typeof createRentalOutageRequestSchema>;
export type CreateOutageResult =
  { outage: RentalOutage; replayed: boolean } | { clash: RentalOutageClash };

function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

async function requireRental(
  db: Tx | PrismaClient,
  organizationId: string,
  serviceId: string,
): Promise<{ status: string }> {
  const service = await db.service.findFirst({
    where: { id: serviceId, organizationId },
    select: { kind: true, status: true },
  });
  if (!service) throw new DomainError('NOT_FOUND', RENTAL_NOT_FOUND);
  if (service.kind !== 'RENTAL') throw new DomainError('BAD_REQUEST', NOT_A_RENTAL);
  return service;
}

/** A rental's items out of use now or planned, soonest first. */
export async function listRentalOutages(
  db: PrismaClient,
  organization: OutageOrganization,
  serviceId: string,
): Promise<RentalOutage[]> {
  await requireRental(db, organization.id, serviceId);
  const now = new Date();
  const rows = await db.rentalOutage.findMany({
    where: {
      organizationId: organization.id,
      serviceId,
      OR: [{ endsAt: null }, { endsAt: { gt: now } }],
    },
    select: RENTAL_OUTAGE_SELECT,
    orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
  });
  return rows.map((row) => toRentalOutage(row, organization.timezone, now));
}

/** Whole local days, except that no start day, or today, is from now (decision 17). */
function outagePeriod(
  input: Pick<CreateInput, 'startDate' | 'lastDate'>,
  timeZone: string,
  now: Date,
): { startsAt: Date; endsAt: Date | null } {
  const { startDate, lastDate } = input;
  const today = toLocal(now, timeZone).date;
  const latest = addDays(today, SCHEDULE_AHEAD_MAX_DAYS);
  if ((startDate !== null && startDate < today) || (lastDate !== null && lastDate < today)) {
    throw new DomainError('BAD_REQUEST', OUTAGE_DAY_PASSED);
  }
  if ((startDate ?? today) > latest || (lastDate ?? today) > latest) {
    throw new DomainError('BAD_REQUEST', OUTAGE_TOO_FAR_AHEAD);
  }
  return {
    startsAt:
      startDate === null || startDate === today ? now : startOfLocalDay(startDate, timeZone),
    endsAt: lastDate === null ? null : startOfLocalDay(addDays(lastDate, 1), timeZone),
  };
}

interface HoldRow {
  id: string;
  unitId: string;
  bookingId: string | null;
  outageId: string | null;
  startsAt: Date;
  endsAt: Date | null;
}
type Hold = UnitHold & Pick<HoldRow, 'bookingId' | 'outageId'>;

/** The rental's holds not over yet. */
async function openHolds(
  tx: Tx,
  organizationId: string,
  serviceId: string,
  now: Date,
): Promise<Hold[]> {
  const rows = await tx.$queryRaw<HoldRow[]>`
    SELECT id, "unitId", "bookingId", "outageId", lower(period) AS "startsAt",
      upper(period) AS "endsAt"
    FROM rental_hold
    WHERE "organizationId" = ${organizationId}::uuid AND "serviceId" = ${serviceId}::uuid
      AND (upper_inf(period) OR upper(period) > ${now})
    ORDER BY lower(period), id`;
  return rows.map(({ startsAt, endsAt, ...hold }) => ({
    ...hold,
    from: startsAt.getTime(),
    to: endsAt?.getTime() ?? Infinity,
  }));
}

/** What a refusal says: when too few are free, what would work, and the bookings in the way. */
async function describeClash(
  tx: Tx,
  organization: OutageOrganization,
  items: number,
  count: number,
  startsAt: Date,
  spans: HeldSpan[],
  holds: Hold[],
): Promise<RentalOutageClash> {
  const short = spans.filter((s) => s.held + count > items);
  const first = short[0];
  if (!first) throw new Error('No clash to describe');
  const inTheWay = new Set(
    holds
      .filter((h) => short.some((s) => h.from < s.to && h.to > s.from))
      .flatMap((h) => h.bookingId ?? []),
  );
  const bookings = await tx.booking.findMany({
    where: { organizationId: organization.id, id: { in: [...inTheWay] } },
    select: {
      id: true,
      guestName: true,
      status: true,
      rentalUnitCount: true,
      rentalStartsAt: true,
      rentalEndsAt: true,
    },
    orderBy: [{ rentalStartsAt: 'asc' }, { id: 'asc' }],
    take: RENTAL_OUTAGE_CLASH_BOOKINGS_MAX,
  });
  const local = (at: Date) => toLocal(at, organization.timezone);
  const at = local(new Date(first.from));
  const lastDate = addDays(at.date, -1);
  return {
    localDate: at.date,
    localTime: at.time,
    free: Math.max(0, items - first.held),
    most: Math.max(0, items - Math.max(...spans.map((s) => s.held))),
    lastDate: lastDate >= local(startsAt).date ? lastDate : null,
    bookings: bookings.map((b) => {
      if (!b.rentalStartsAt || !b.rentalEndsAt || b.rentalUnitCount === null) {
        throw new Error('A rental booking without its period (booking_item_check)');
      }
      const out = local(b.rentalStartsAt);
      const back = local(b.rentalEndsAt);
      return {
        id: b.id,
        guestName: b.guestName,
        status: b.status,
        count: b.rentalUnitCount,
        localDate: out.date,
        localTime: out.time,
        returnDate: back.date,
        returnTime: back.time,
      };
    }),
    bookingCount: inTheWay.size,
  };
}

/** A booking whose items must move is being changed by someone else: tried again. */
class BookingsBusyError extends Error {}

/**
 * Moves holds that have not started to other units, deleted then inserted, so two may trade
 * places. Everywhere else a booking is locked before its rental; here the rental is locked
 * first, so a booking locked by another transaction is never waited for (that could deadlock).
 */
async function moveHolds(
  tx: Tx,
  organizationId: string,
  serviceId: string,
  holds: Hold[],
  moves: Map<string, string>,
): Promise<void> {
  const moved = holds.filter((h) => moves.has(h.id));
  if (moved.length === 0) return;
  const bookingIds = [...new Set(moved.flatMap((h) => h.bookingId ?? []))];
  const locked = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM booking
    WHERE id = ANY(${bookingIds}::uuid[]) AND "organizationId" = ${organizationId}::uuid
      AND status IN ('PENDING', 'CONFIRMED')
    FOR SHARE SKIP LOCKED`;
  if (locked.length < bookingIds.length) throw new BookingsBusyError();
  await tx.$executeRaw`
    DELETE FROM rental_hold
    WHERE "organizationId" = ${organizationId}::uuid AND id = ANY(${moved.map((h) => h.id)}::uuid[])`;
  const rows = moved.map((h) => ({
    id: h.id,
    bookingId: h.bookingId,
    outageId: h.outageId,
    unitId: moves.get(h.id),
    from: new Date(h.from).toISOString(),
    to: h.to === Infinity ? null : new Date(h.to).toISOString(),
  }));
  await tx.$executeRaw`
    INSERT INTO rental_hold (id, "organizationId", "serviceId", "bookingId", "outageId", "unitId",
      period)
    SELECT h.id, ${organizationId}::uuid, ${serviceId}::uuid, h."bookingId", h."outageId",
      h."unitId", tstzrange(h."from", h."to", '[)')
    FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb)
      AS h(id uuid, "bookingId" uuid, "outageId" uuid, "unitId" uuid, "from" timestamptz,
        "to" timestamptz)`;
}

async function takeOut(
  tx: Tx,
  organization: OutageOrganization,
  serviceId: string,
  input: CreateInput,
): Promise<CreateOutageResult> {
  if (!(await lockRentalService(tx, organization.id, serviceId))) {
    throw new DomainError('NOT_FOUND', RENTAL_NOT_FOUND);
  }
  const { status } = await requireRental(tx, organization.id, serviceId);
  // Read under the lock, so holds placed while waiting for it are before "now" or after it.
  const now = new Date();
  const { count, note } = input;

  const earlier = await tx.rentalOutage.findFirst({
    where: { id: input.idempotencyKey, organizationId: organization.id, serviceId },
    select: RENTAL_OUTAGE_SELECT,
  });
  if (earlier) {
    const outage = toRentalOutage(earlier, organization.timezone, now);
    if (outage.count !== count || outage.note !== note || outage.lastDate !== input.lastDate) {
      throw new DomainError('CONFLICT', OUTAGE_KEY_USED);
    }
    return { outage, replayed: true };
  }
  if (status === 'ARCHIVED') throw new DomainError('CONFLICT', RENTAL_ARCHIVED);

  const { startsAt, endsAt } = outagePeriod(input, organization.timezone, now);
  const units = await tx.rentalUnit.findMany({
    where: { organizationId: organization.id, serviceId, removedAt: null },
    select: { id: true },
    orderBy: { number: 'asc' },
  });
  if (count > units.length) throw new DomainError('BAD_REQUEST', tooManyOutMessage(units.length));

  const holds = await openHolds(tx, organization.id, serviceId, now);
  const period = { from: startsAt.getTime(), to: endsAt?.getTime() ?? Infinity };
  const spans = heldSpans(holds, period.from, period.to);
  if (spans.some((s) => s.held + count > units.length)) {
    return {
      clash: await describeClash(
        tx,
        organization,
        units.length,
        count,
        startsAt,
        spans,
        holds.filter((h) => h.from < period.to && h.to > period.from),
      ),
    };
  }
  // Units free for the whole time, if there are enough; otherwise others make room.
  const unitIds = units.map((u) => u.id);
  const free = unitIds.filter(
    (id) => !holds.some((h) => h.unitId === id && h.from < period.to && h.to > period.from),
  );
  const fit =
    free.length >= count
      ? { units: free.slice(0, count), moves: new Map<string, string>() }
      : fitHolds(unitIds, holds, { count, ...period }, now.getTime());
  if (!fit) throw new Error('Rental holds could not be fitted, though enough items are free');
  await moveHolds(tx, organization.id, serviceId, holds, fit.moves);

  const row = await tx.rentalOutage.create({
    data: {
      id: input.idempotencyKey,
      organizationId: organization.id,
      serviceId,
      unitCount: count,
      startsAt,
      endsAt,
      note,
    },
    select: RENTAL_OUTAGE_SELECT,
  });
  const holdIds = fit.units.map(() => randomUUID());
  await tx.$executeRaw`
    INSERT INTO rental_hold (id, "organizationId", "serviceId", "outageId", "unitId", period)
    SELECT h.id, o."organizationId", o."serviceId", o.id, h.unit,
      tstzrange(o."startsAt", o."endsAt", '[)')
    FROM rental_outage o, unnest(${holdIds}::uuid[], ${fit.units}::uuid[]) AS h(id, unit)
    WHERE o.id = ${row.id}::uuid`;
  return { outage: toRentalOutage(row, organization.timezone, now), replayed: false };
}

const ATTEMPTS = 4;

/**
 * Takes some of a rental's items out of use, or says which bookings are in the way and changes
 * nothing. A request sent twice with one key takes them out once.
 */
export async function createRentalOutage(
  db: PrismaClient,
  organization: OutageOrganization,
  serviceId: string,
  input: CreateInput,
): Promise<CreateOutageResult> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await db.$transaction((tx) => takeOut(tx, organization, serviceId, input));
    } catch (err) {
      if (err instanceof BookingsBusyError) {
        if (attempt >= ATTEMPTS) throw new DomainError('CONFLICT', OUTAGE_BUSY);
        await new Promise((resolve) => setTimeout(resolve, 100 * attempt));
        continue;
      }
      // The key is the outage's id, its only value that must be unique here: it names another
      // rental's outage, which is not said.
      if (isUniqueViolation(err, '')) throw new DomainError('CONFLICT', OUTAGE_KEY_USED);
      if (isOverlapViolation(err)) throw new DomainError('CONFLICT', OUTAGE_BUSY);
      throw err;
    }
  }
}

/**
 * Puts items back in use at once: an outage in progress ends now, a planned one is removed. False
 * when it had already ended.
 */
export async function endRentalOutage(
  db: PrismaClient,
  organizationId: string,
  serviceId: string,
  outageId: string,
): Promise<boolean> {
  return db.$transaction(async (tx) => {
    if (!(await lockRentalService(tx, organizationId, serviceId))) {
      throw new DomainError('NOT_FOUND', RENTAL_NOT_FOUND);
    }
    const outage = await tx.rentalOutage.findFirst({
      where: { id: outageId, organizationId, serviceId },
      select: { startsAt: true, endsAt: true },
    });
    if (!outage) throw new DomainError('NOT_FOUND', OUTAGE_NOT_FOUND);
    const now = new Date();
    if (outage.endsAt !== null && outage.endsAt <= now) return false;
    if (outage.startsAt >= now) {
      // Its holds go with it (ON DELETE CASCADE).
      await tx.rentalOutage.delete({ where: { id: outageId } });
      return true;
    }
    await tx.rentalOutage.update({ where: { id: outageId }, data: { endsAt: now } });
    await tx.$executeRaw`
      UPDATE rental_hold h SET period = tstzrange(o."startsAt", o."endsAt", '[)')
      FROM rental_outage o
      WHERE o.id = h."outageId" AND o.id = ${outageId}::uuid
        AND h."organizationId" = ${organizationId}::uuid`;
    return true;
  });
}
