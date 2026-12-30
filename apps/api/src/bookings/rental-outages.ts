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
import { isUniqueViolation, roomsSold, type Tx } from './bookings';
import {
  isOverlapViolation,
  RENTAL_ARCHIVED,
  RENTAL_OUTAGE_SELECT,
  toRentalOutage,
} from './rentals';
import { isDeadlock, lockListing } from './listing-lock';
import { heldSpans, type HeldSpan } from './rental-units';
import { BookingsBusyError, moveHolds, openHolds, placeUnits, type Hold } from './unit-holds';

// Rental items out of use (ADR-0021 decisions 13-19). An outage holds hidden units as a booking
// does, so guests, staff and late deposits cannot book them, and `rental_hold_no_overlap` is the
// backstop. Every write locks the rental's service row first, as bookings do. Bookings in the way
// are never cancelled: the outage is refused, with the bookings (decision 14).
//
// An accommodation's rooms go out the same way (ADR-0022 decision 9), but by whole nights, as they
// are booked: from local midnight, even when tonight is the first.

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

/** Taking one room out closes the house, so the house has nothing of its own to take out. */
export const HOUSE_OUT_BY_ROOM =
  'This house is made of its rooms. Take the rooms out of use on their own pages; one is enough to close the house.';

export function tooManyRoomsOutMessage(rooms: number): string {
  return `You have ${rooms} ${rooms === 1 ? 'room' : 'rooms'} like this.`;
}

export function tooManyOutMessage(items: number): string {
  return `This rental has ${items} ${items === 1 ? 'item' : 'items'}.`;
}

type CreateInput = z.output<typeof createRentalOutageRequestSchema>;
export type CreateOutageResult =
  { outage: RentalOutage; replayed: boolean } | { clash: RentalOutageClash };

function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

async function requireUnits(
  db: Tx | PrismaClient,
  organizationId: string,
  serviceId: string,
): Promise<{ kind: 'RENTAL' | 'ACCOMMODATION'; status: string }> {
  const service = await db.service.findFirst({
    where: { id: serviceId, organizationId },
    select: { kind: true, status: true },
  });
  if (!service) throw new DomainError('NOT_FOUND', RENTAL_NOT_FOUND);
  const { kind, status } = service;
  if (kind !== 'RENTAL' && kind !== 'ACCOMMODATION') {
    throw new DomainError('BAD_REQUEST', NOT_A_RENTAL);
  }
  return { kind, status };
}

/** A rental's items out of use now or planned, soonest first. */
export async function listRentalOutages(
  db: PrismaClient,
  organization: OutageOrganization,
  serviceId: string,
): Promise<RentalOutage[]> {
  await requireUnits(db, organization.id, serviceId);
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

/**
 * Whole local days. For a rental, no start day, or today, is from now (decision 17); for rooms it
 * is tonight, so the whole night.
 */
function outagePeriod(
  input: Pick<CreateInput, 'startDate' | 'lastDate'>,
  timeZone: string,
  now: Date,
  byNight: boolean,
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
      !byNight && (startDate === null || startDate === today)
        ? now
        : startOfLocalDay(startDate ?? today, timeZone),
    endsAt: lastDate === null ? null : startOfLocalDay(addDays(lastDate, 1), timeZone),
  };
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
      priceLines: true,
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
        count: roomsSold(b.priceLines, b.rentalUnitCount),
        localDate: out.date,
        localTime: out.time,
        returnDate: back.date,
        returnTime: back.time,
      };
    }),
    bookingCount: inTheWay.size,
  };
}

async function takeOut(
  tx: Tx,
  organization: OutageOrganization,
  serviceId: string,
  input: CreateInput,
): Promise<CreateOutageResult> {
  const links = await lockListing(tx, organization.id, serviceId);
  if (!links) throw new DomainError('NOT_FOUND', RENTAL_NOT_FOUND);
  if (links.roomIds.length > 0) throw new DomainError('CONFLICT', HOUSE_OUT_BY_ROOM);
  const { kind, status } = await requireUnits(tx, organization.id, serviceId);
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

  const { startsAt, endsAt } = outagePeriod(
    input,
    organization.timezone,
    now,
    kind === 'ACCOMMODATION',
  );
  const units = await tx.rentalUnit.findMany({
    where: { organizationId: organization.id, serviceId, removedAt: null },
    select: { id: true },
    orderBy: { number: 'asc' },
  });
  if (count > units.length) {
    const tooMany = kind === 'RENTAL' ? tooManyOutMessage : tooManyRoomsOutMessage;
    throw new DomainError('BAD_REQUEST', tooMany(units.length));
  }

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
  const fit = placeUnits(
    units.map((u) => u.id),
    holds,
    { count, ...period },
    now.getTime(),
  );
  if (!fit) throw new Error('Rental holds could not be fitted, though enough items are free');
  await moveHolds(tx, organization.id, holds, fit.moves);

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
      if (err instanceof BookingsBusyError || isDeadlock(err)) {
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
  organization: OutageOrganization,
  serviceId: string,
  outageId: string,
): Promise<boolean> {
  const organizationId = organization.id;
  return db.$transaction(async (tx) => {
    if (!(await lockListing(tx, organizationId, serviceId))) {
      throw new DomainError('NOT_FOUND', RENTAL_NOT_FOUND);
    }
    const outage = await tx.rentalOutage.findFirst({
      where: { id: outageId, organizationId, serviceId },
      select: { startsAt: true, endsAt: true },
    });
    if (!outage) throw new DomainError('NOT_FOUND', OUTAGE_NOT_FOUND);
    const { kind } = await requireUnits(tx, organizationId, serviceId);
    // Rooms are back from tonight: a night is held whole, so an end at noon would still close it.
    const now = new Date();
    const back =
      kind === 'ACCOMMODATION'
        ? startOfLocalDay(toLocal(now, organization.timezone).date, organization.timezone)
        : now;
    if (outage.endsAt !== null && outage.endsAt <= now) return false;
    if (outage.startsAt >= back) {
      // Its holds go with it (ON DELETE CASCADE).
      await tx.rentalOutage.delete({ where: { id: outageId } });
      return true;
    }
    await tx.rentalOutage.update({ where: { id: outageId }, data: { endsAt: back } });
    await tx.$executeRaw`
      UPDATE rental_hold h SET period = tstzrange(o."startsAt", o."endsAt", '[)')
      FROM rental_outage o
      WHERE o.id = h."outageId" AND o.id = ${outageId}::uuid
        AND h."organizationId" = ${organizationId}::uuid`;
    return true;
  });
}
