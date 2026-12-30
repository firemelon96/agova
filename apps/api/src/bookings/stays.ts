import { canCheckInOn, nightCount, priceStay, stayNights, type StayService } from '@agova/booking';
import type { PrismaClient } from '@agova/db';
import {
  SCHEDULE_AHEAD_MAX_DAYS,
  type BookingDetail,
  type rentalDaysQuerySchema,
  type StayAvailability,
  type StayNights,
  type createStayBookingRequestSchema,
  type stayAvailabilityQuerySchema,
} from '@agova/validation';
import type { z } from 'zod';
import { NOT_ACCOMMODATION } from '../catalog/accommodation';
import { datesBetween, startOfLocalDay, toLocal } from '../departures/local-time';
import { DomainError } from '../http';
import {
  isUniqueViolation,
  loadDetail,
  newReference,
  type BookingOrganization,
  type Tx,
} from './bookings';
import {
  busiest,
  insertHolds,
  isOverlapViolation,
  RENTAL_OUTAGE_SELECT,
  toRentalOutage,
} from './rentals';
import { isDeadlock, listingLinks, lockListing } from './listing-lock';
import { heldSpans } from './rental-units';
import { BookingsBusyError, moveHolds, openHolds, placeUnits, type Hold } from './unit-holds';

// Stays (ADR-0022): a booking holds some of an accommodation's hidden numbered rooms for its
// nights, from local midnight on the check-in date to local midnight on the check-out date.
// Allocation is as for rentals: lock the listing's service row, choose the rooms, insert the
// booking and its holds, with `rental_hold_no_overlap` as the backstop. A guest keeps one room for
// the whole stay (decision 5): when enough rooms are free every night but not the same ones, stays
// that have not started move between the hidden rooms.
//
// An entire house also rented by the room (decision 14) has no unit of its own: its booking holds
// every room of every type in it, so it is free only when they all are. The house and its rooms
// are locked together (listing-lock), so a house and one of its rooms are never sold for the same
// night, even when booked at the same moment.

export type CreateStayBookingInput = z.output<typeof createStayBookingRequestSchema>;

const NOT_FOUND = 'Accommodation not found';
export const STAY_CHECK_IN_PASSED = 'This check-in date has passed. Pick today or a later date.';
export const STAY_TOO_FAR_AHEAD = `Pick a check-in date within ${SCHEDULE_AHEAD_MAX_DAYS} days.`;
export const STAY_ARCHIVED = 'This accommodation is archived. Publish it again to book it.';
export const STAY_TAKEN =
  'Another booking has just taken these nights. Check what is free and try again.';

/** Why a stay can't have the rooms it asks for. */
export function stayFreeMessage(free: number, wanted: number): string {
  if (free === 0) return 'No room is free for the whole stay. Pick other dates.';
  return `Only ${free} ${free === 1 ? 'room is' : 'rooms are'} free for the whole stay, fewer than the ${wanted} asked for.`;
}

export const HOUSE_NOT_FREE =
  'The house is not free for the whole stay: it or one of its rooms is taken. Pick other dates.';

/** "The night of Mon, 11 Jan 2027 is closed." */
export function stayClosedMessage(nights: readonly string[]): string {
  const label = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'UTC',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(new Date(`${nights[0]}T00:00:00Z`));
  const others = nights.length - 1;
  return others === 0
    ? `The night of ${label} is closed. Pick other dates.`
    : `The night of ${label} and ${others} more of this stay are closed. Pick other dates.`;
}

const SERVICE_SELECT = {
  kind: true,
  name: true,
  status: true,
  depositPercent: true,
  defaultCapacity: true,
  guestsPerUnit: true,
  nightlyPrice: true,
  adultsIncluded: true,
  extraAdultFee: true,
  minNights: true,
  checkInMinute: true,
  checkOutMinute: true,
  refundDays: true,
  seasons: { select: { name: true, firstNight: true, lastNight: true, nightlyPrice: true } },
} as const;

const dateString = (value: Date) => value.toISOString().slice(0, 10);
const nextDay = (date: string) => dateString(new Date(Date.parse(date) + 86_400_000));

/** The listing with its prices, or a refusal: not this organization's, or not accommodation. */
async function readListing(db: Tx | PrismaClient, organizationId: string, serviceId: string) {
  const row = await db.service.findFirst({
    where: { id: serviceId, organizationId },
    select: SERVICE_SELECT,
  });
  if (!row) throw new DomainError('NOT_FOUND', NOT_FOUND);
  if (row.kind !== 'ACCOMMODATION') throw new DomainError('BAD_REQUEST', NOT_ACCOMMODATION);
  const { guestsPerUnit, nightlyPrice, adultsIncluded, extraAdultFee, minNights } = row;
  const { checkInMinute, checkOutMinute } = row;
  if (
    guestsPerUnit === null ||
    nightlyPrice === null ||
    adultsIncluded === null ||
    extraAdultFee === null ||
    minNights === null ||
    checkInMinute === null ||
    checkOutMinute === null
  ) {
    throw new Error('Accommodation without its settings (service_accommodation_check)');
  }
  const config: StayService = {
    name: row.name,
    roomCount: row.defaultCapacity,
    guestsPerRoom: guestsPerUnit,
    adultsIncluded,
    extraAdultFee,
    nightlyPrice,
    minNights,
    seasons: row.seasons.map((s) => ({
      ...s,
      firstNight: dateString(s.firstNight),
      lastNight: dateString(s.lastNight),
    })),
  };
  return {
    config,
    status: row.status,
    checkInMinute,
    checkOutMinute,
    /** Kept on the booking only where a deposit is asked for (booking_stay_check). */
    refundDays: row.depositPercent === null ? null : row.refundDays,
  };
}

/** The stay's nights that are closed (decision 8). */
async function closedNights(
  db: Tx | PrismaClient,
  organizationId: string,
  serviceId: string,
  { checkIn, checkOut }: { checkIn: string; checkOut: string },
): Promise<string[]> {
  const rows = await db.serviceClosedDate.findMany({
    where: {
      organizationId,
      serviceId,
      date: { gte: new Date(`${checkIn}T00:00:00Z`), lt: new Date(`${checkOut}T00:00:00Z`) },
    },
    select: { date: true },
    orderBy: { date: 'asc' },
  });
  return rows.map((row) => dateString(row.date));
}

/** The most rooms held on any of the nights: as many must be free as the stay asks for. */
function mostHeld(holds: readonly Hold[], from: number, to: number): number {
  return Math.max(...heldSpans(holds, from, to).map((s) => s.held));
}

async function unitIds(
  db: Tx | PrismaClient,
  organizationId: string,
  serviceIds: readonly string[],
): Promise<string[]> {
  const units = await db.rentalUnit.findMany({
    where: { organizationId, serviceId: { in: [...serviceIds] }, removedAt: null },
    select: { id: true },
    orderBy: [{ serviceId: 'asc' }, { number: 'asc' }],
  });
  return units.map((u) => u.id);
}

/** Rooms free over [from, to); an entire house is one, free when nothing in it is held. */
function freeOver(
  isHouse: boolean,
  units: number,
  holds: readonly Hold[],
  from: number,
  to: number,
): number {
  const held = mostHeld(holds, from, to);
  if (isHouse) return units > 0 && held === 0 ? 1 : 0;
  return Math.max(0, units - held);
}

/**
 * How many rooms are free for a stay, and on each of its nights (board StayNewBooking). A read
 * only: the booking checks again under the lock.
 */
export async function stayAvailability(
  db: PrismaClient,
  organization: BookingOrganization,
  serviceId: string,
  stay: z.output<typeof stayAvailabilityQuerySchema>,
): Promise<StayAvailability> {
  await readListing(db, organization.id, serviceId);
  const from = startOfLocalDay(stay.checkIn, organization.timezone);
  // One statement each, but in one snapshot, so the counts agree with each other.
  const { isHouse, units, holds, closed } = await db.$transaction(
    async (tx) => {
      const { roomIds } = await listingLinks(tx, organization.id, serviceId);
      const unitsOf = roomIds.length > 0 ? roomIds : [serviceId];
      return {
        isHouse: roomIds.length > 0,
        units: (await unitIds(tx, organization.id, unitsOf)).length,
        holds: await openHolds(tx, organization.id, unitsOf, from),
        closed: new Set(await closedNights(tx, organization.id, serviceId, stay)),
      };
    },
    { isolationLevel: 'RepeatableRead' },
  );
  const at = (date: string) => startOfLocalDay(date, organization.timezone).getTime();
  const dates = [...stayNights(stay.checkIn, stay.checkOut), stay.checkOut];
  const nights = dates.slice(0, -1).map((night, i) => ({
    night,
    free: freeOver(isHouse, units, holds, at(night), at(dates[i + 1]!)),
    closed: closed.has(night),
  }));
  // Stays not started can move, so as many are free for the whole stay as on its fullest night.
  return { roomCount: isHouse ? 1 : units, free: Math.min(...nights.map((n) => n.free)), nights };
}

interface NightHoldRow {
  serviceId: string;
  unitServiceId: string;
  outageId: string | null;
  startsAt: Date;
  endsAt: Date | null;
}

/**
 * Each accommodation's nights, for Bookings Week, Month and the day sheet (boards StayBookingsWeek
 * and StayBookingsMonth): rooms free, booked and out of use, closed nights and season prices.
 * Archived ones are left out, as archived rentals are. Holds are read by whose rooms they are on,
 * so a house's booking also takes its rooms' nights, and a room held in any way the house's.
 */
export async function stayNightsOf(
  db: PrismaClient,
  organization: BookingOrganization,
  query: z.output<typeof rentalDaysQuerySchema>,
): Promise<StayNights[]> {
  const { id: organizationId, timezone } = organization;
  const services = await db.service.findMany({
    where: {
      organizationId,
      kind: 'ACCOMMODATION',
      status: { not: 'ARCHIVED' },
      ...(query.serviceId ? { id: query.serviceId } : {}),
    },
    select: {
      id: true,
      name: true,
      guestsPerUnit: true,
      seasons: { select: { firstNight: true, lastNight: true } },
      roomOf: { select: { houseServiceId: true } },
      houseRooms: { select: { roomServiceId: true } },
    },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
  });
  if (services.length === 0) return [];
  const ids = services.map((s) => s.id);
  // A house's rooms may be archived, or left out by the filter; they close it all the same.
  const holdIds = [
    ...new Set([...ids, ...services.flatMap((s) => s.houseRooms.map((r) => r.roomServiceId))]),
  ];
  const rangeStart = startOfLocalDay(query.from, timezone);
  const rangeEnd = startOfLocalDay(nextDay(query.to), timezone);
  const [units, holds, closed, outages] = await Promise.all([
    db.rentalUnit.groupBy({
      by: ['serviceId'],
      where: { organizationId, serviceId: { in: ids }, removedAt: null },
      _count: { _all: true },
    }),
    db.$queryRaw<NightHoldRow[]>`
      SELECT h."serviceId", h."unitServiceId", h."outageId", lower(h.period) AS "startsAt",
        upper(h.period) AS "endsAt"
      FROM rental_hold h
      WHERE h."organizationId" = ${organizationId}::uuid
        AND h."unitServiceId" = ANY(${holdIds}::uuid[])
        AND h.period && tstzrange(${rangeStart}, ${rangeEnd}, '[)')`,
    db.serviceClosedDate.findMany({
      where: {
        organizationId,
        serviceId: { in: ids },
        date: { gte: new Date(`${query.from}T00:00:00Z`), lte: new Date(`${query.to}T00:00:00Z`) },
      },
      select: { serviceId: true, date: true },
    }),
    db.rentalOutage.findMany({
      where: {
        organizationId,
        serviceId: { in: ids },
        startsAt: { lt: rangeEnd },
        // One whose last night was the day before still shows until midday of the first day.
        OR: [{ endsAt: null }, { endsAt: { gte: rangeStart } }],
      },
      select: RENTAL_OUTAGE_SELECT,
      orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
    }),
  ]);
  const roomCounts = new Map(units.map((u) => [u.serviceId, u._count._all]));
  const closedSet = new Set(closed.map((c) => `${c.serviceId}|${dateString(c.date)}`));
  const now = new Date();
  const windows = datesBetween(query.from, query.to).map((night) => ({
    night,
    from: startOfLocalDay(night, timezone).getTime(),
    to: startOfLocalDay(nextDay(night), timezone).getTime(),
  }));
  return services.map((service) => {
    const isHouse = service.houseRooms.length > 0;
    const roomCount = isHouse ? 1 : (roomCounts.get(service.id) ?? 0);
    const unitsOf = new Set(
      isHouse ? service.houseRooms.map((r) => r.roomServiceId) : [service.id],
    );
    const own = holds.filter((h) => unitsOf.has(h.unitServiceId));
    const seasons = service.seasons.map((s) => ({
      first: dateString(s.firstNight),
      last: dateString(s.lastNight),
    }));
    return {
      serviceId: service.id,
      name: service.name,
      roomCount,
      guestsPerRoom: service.guestsPerUnit ?? 1,
      houseId: service.roomOf?.houseServiceId ?? null,
      isHouse,
      nights: windows.map((w) => {
        const held = own
          .map((h) => ({
            whole: h.serviceId === service.id,
            outOfUse: h.outageId !== null,
            from: Math.max(h.startsAt.getTime(), w.from),
            to: Math.min(h.endsAt?.getTime() ?? Infinity, w.to),
          }))
          .filter((h) => h.to > h.from);
        return {
          night: w.night,
          // One room held in any way closes the house; it is booked only when booked whole.
          free: isHouse ? (held.length > 0 ? 0 : 1) : Math.max(0, roomCount - busiest(held)),
          booked: isHouse
            ? Number(held.some((h) => h.whole))
            : busiest(held.filter((h) => !h.outOfUse)),
          outOfUse: isHouse ? 0 : busiest(held.filter((h) => h.outOfUse)),
          closed: closedSet.has(`${service.id}|${w.night}`),
          season: seasons.some((s) => s.first <= w.night && w.night <= s.last),
        };
      }),
      outages: outages
        .filter((o) => o.serviceId === service.id)
        .map((o) => toRentalOutage(o, timezone, now)),
    };
  });
}

async function insertStayBooking(
  tx: Tx,
  organization: BookingOrganization,
  actorId: string,
  input: CreateStayBookingInput,
): Promise<BookingDetail> {
  const { timezone } = organization;
  const links = await lockListing(tx, organization.id, input.serviceId);
  if (!links) throw new DomainError('NOT_FOUND', NOT_FOUND);
  const isHouse = links.roomIds.length > 0;
  // All read under the lock: closing a night, editing the listing and other bookings wait for it.
  const listing = await readListing(tx, organization.id, input.serviceId);
  if (listing.status === 'ARCHIVED') throw new DomainError('CONFLICT', STAY_ARCHIVED);
  const now = new Date();
  const local = toLocal(now, timezone);
  const [hour = 0, minute = 0] = local.time.split(':').map(Number);
  const today = { date: local.date, minute: hour * 60 + minute };
  if (!canCheckInOn(input.checkIn, today, listing.checkInMinute, 'STAFF')) {
    throw new DomainError('CONFLICT', STAY_CHECK_IN_PASSED);
  }
  if (nightCount(local.date, input.checkIn) > SCHEDULE_AHEAD_MAX_DAYS) {
    throw new DomainError('BAD_REQUEST', STAY_TOO_FAR_AHEAD);
  }
  const priced = priceStay(listing.config, input, { override: input.priceOverride });
  if (!priced.ok) throw new DomainError('BAD_REQUEST', priced.message);
  const { price } = priced;
  const closed = await closedNights(tx, organization.id, input.serviceId, input);
  if (closed.length > 0) throw new DomainError('CONFLICT', stayClosedMessage(closed));

  const startsAt = startOfLocalDay(input.checkIn, timezone);
  const endsAt = startOfLocalDay(input.checkOut, timezone);
  const unitsOf = isHouse ? links.roomIds : [input.serviceId];
  const rooms = await unitIds(tx, organization.id, unitsOf);
  const holds = await openHolds(tx, organization.id, unitsOf, now);
  const period = { from: startsAt.getTime(), to: endsAt.getTime() };
  const free = freeOver(isHouse, rooms.length, holds, period.from, period.to);
  if (free < input.rooms) {
    throw new DomainError(
      'CONFLICT',
      isHouse ? HOUSE_NOT_FREE : stayFreeMessage(free, input.rooms),
    );
  }
  let units = rooms;
  if (!isHouse) {
    const fit = placeUnits(rooms, holds, { count: input.rooms, ...period }, now.getTime());
    if (!fit) throw new Error('Stays could not be fitted, though enough rooms are free');
    await moveHolds(tx, organization.id, holds, fit.moves);
    units = fit.units;
  }

  const booking = await tx.booking.create({
    data: {
      organizationId: organization.id,
      rentalServiceId: input.serviceId,
      rentalStartsAt: startsAt,
      rentalEndsAt: endsAt,
      // What it holds; what was sold is in its price lines (roomsSold).
      rentalUnitCount: units.length,
      rentalPeriodUnit: 'NIGHT',
      checkInMinute: listing.checkInMinute,
      checkOutMinute: listing.checkOutMinute,
      refundDays: listing.refundDays,
      idempotencyKey: input.idempotencyKey,
      reference: newReference(),
      // As for tours: a staff booking is confirmed when saved and takes no deposit (ADR-0005).
      status: 'CONFIRMED',
      adults: input.adults,
      children: input.children,
      seatsHeld: input.adults + input.children,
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
  await insertHolds(tx, organization.id, input.serviceId, booking.id, units, {
    startsAt,
    endsAt,
  });
  return loadDetail(tx, organization, booking.id);
}

/** The booking an idempotency key already made, or null; refused when it was another request. */
async function replayOf(
  db: PrismaClient,
  organization: BookingOrganization,
  input: CreateStayBookingInput,
): Promise<BookingDetail | null> {
  const existing = await db.booking.findUnique({
    where: {
      organizationId_idempotencyKey: {
        organizationId: organization.id,
        idempotencyKey: input.idempotencyKey,
      },
    },
    select: { id: true, rentalServiceId: true },
  });
  if (!existing) return null;
  const made = await loadDetail(db, organization, existing.id);
  const { stay, guest, price } = made;
  const override = input.priceOverride;
  const same =
    stay !== null &&
    existing.rentalServiceId === input.serviceId &&
    stay.checkIn === input.checkIn &&
    stay.checkOut === input.checkOut &&
    stay.rooms === input.rooms &&
    made.adults === input.adults &&
    made.children === input.children &&
    made.source === input.source &&
    made.sourceNote === input.sourceNote &&
    guest.name === input.guest.name &&
    guest.phone === input.guest.phone &&
    guest.email === (input.guest.email ?? null) &&
    made.notes === input.notes &&
    price.overrideReason === (override?.reason ?? null) &&
    (override === undefined || price.priceAmount === override.amount);
  if (!same) {
    throw new DomainError('CONFLICT', 'This idempotency key was already used for another booking.');
  }
  return made;
}

const ATTEMPTS = 4;

/**
 * Books an accommodation's rooms for some nights: confirmed when saved, priced from the listing as
 * it is now and kept at that price. A request repeating an idempotency key gets the booking that
 * key already made (`replayed: true`); a repeated key with a different request is refused (409).
 */
export async function createStayBooking(
  db: PrismaClient,
  organization: BookingOrganization,
  actorId: string,
  input: CreateStayBookingInput,
): Promise<{ booking: BookingDetail; replayed: boolean }> {
  const earlier = await replayOf(db, organization, input);
  if (earlier) return { booking: earlier, replayed: true };
  for (let attempt = 1; ; attempt++) {
    try {
      const booking = await db.$transaction((tx) =>
        insertStayBooking(tx, organization, actorId, input),
      );
      return { booking, replayed: false };
    } catch (err) {
      // The same key may have booked meanwhile: its booking is the answer.
      const made = await replayOf(db, organization, input);
      if (made) return { booking: made, replayed: true };
      if (attempt < ATTEMPTS) {
        if (isUniqueViolation(err, 'reference')) continue;
        if (err instanceof BookingsBusyError || isDeadlock(err)) {
          await new Promise((resolve) => setTimeout(resolve, 100 * attempt));
          continue;
        }
      }
      // Every path locks the listing first, so an overlap is the database's backstop speaking.
      if (err instanceof BookingsBusyError || isDeadlock(err) || isOverlapViolation(err)) {
        throw new DomainError('CONFLICT', STAY_TAKEN);
      }
      throw err;
    }
  }
}
