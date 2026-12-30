import {
  canCheckInOn,
  depositFor,
  nightCount,
  priceStay,
  STAY_ONLINE_NIGHTS_MAX,
  stayNights,
  type StayService,
  needsDepositOnline,
} from '@agova/booking';
import type { PrismaClient } from '@agova/db';
import type { CreatedCheckout } from '@agova/payments';
import {
  BOOKING_HOLD_MINUTES,
  minuteToTimeInput,
  SCHEDULE_AHEAD_MAX_DAYS,
  type BookingDetail,
  type BookingSource,
  type PublicStayNight,
  type publicStayNightsQuerySchema,
  type rentalDaysQuerySchema,
  type StayAvailability,
  type StayNights,
  type createStayBookingRequestSchema,
  type stayAvailabilityQuerySchema,
  listingDetailsSchema,
} from '@agova/validation';
import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import { NOT_ACCOMMODATION } from '../catalog/accommodation';
import { datesBetween, startOfLocalDay, toLocal } from '../departures/local-time';
import { DomainError } from '../http';
import {
  checkHoldCooldown,
  createDepositAttempt,
  DEPOSIT_UNAVAILABLE_MESSAGE,
  holdLimit,
  isUniqueViolation,
  loadDetail,
  newReference,
  type BookingChannel,
  type BookingOrganization,
  type DepositDraft,
  type DepositPlan,
  type HoldPlace,
  type Tx,
} from './bookings';
import {
  busiest,
  checkUnpaidRentals,
  insertHolds,
  isOverlapViolation,
  lockUnpaidRentals,
  RENTAL_OUTAGE_SELECT,
  toRentalOutage,
} from './rentals';
import { isDeadlock, listingLinks, lockListing, type ListingLinks } from './listing-lock';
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
//
// Guests book one room, or a house, online (decision 11): published ones only, tonight until the
// check-in time, at most 30 nights, held for 15 minutes while a deposit is paid. On any night,
// unpaid online bookings together take at most half of the rooms, and a house as one item.

/** The staff request, or a guest's mapped to it: one room, source ONLINE, no override. */
export type CreateStayBookingInput = Omit<
  z.output<typeof createStayBookingRequestSchema>,
  'source'
> & { source: BookingSource };
type StayDates = Pick<CreateStayBookingInput, 'checkIn' | 'checkOut'>;

const NOT_FOUND = 'Accommodation not found';
export const STAY_CHECK_IN_PASSED = 'This check-in date has passed. Pick today or a later date.';
export const STAY_TOO_FAR_AHEAD = `Pick a check-in date within ${SCHEDULE_AHEAD_MAX_DAYS} days.`;
export const STAY_ARCHIVED = 'This accommodation is archived. Publish it again to book it.';
export const STAY_TAKEN =
  'Another booking has just taken these nights. Check what is free and try again.';
export const STAY_NOT_ONLINE = 'This is booked with the business. Please contact them.';
export const STAY_HELD = `Someone else is booking the last room open online for these nights. Try again in ${BOOKING_HOLD_MINUTES} minutes, or contact the business.`;
export const STAY_PRICE_CHANGED =
  'The price or the deposit terms of this stay just changed. Reload the page to see them, then book.';

/** Why a stay can't have the rooms it asks for. */
/** Who books, and for a guest what their page showed: refused when it is no longer so. */
type StayChannel = BookingChannel & {
  shown?: { totalAmount: number; depositAmount: number | null; refundDays: number | null };
};

export function stayFreeMessage(free: number, wanted: number): string {
  if (free === 0) return 'No room is free for the whole stay. Pick other dates.';
  return `Only ${free} ${free === 1 ? 'room is' : 'rooms are'} free for the whole stay, fewer than the ${wanted} asked for.`;
}

/** "Tonight can be booked online until 14:00. …" */
export function stayTonightMessage(checkInMinute: number): string {
  return `Tonight can be booked online until ${minuteToTimeInput(checkInMinute)}. Pick another day or contact the business.`;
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
  confirmationMode: true,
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
  listingDetails: true,
  _count: { select: { houseRooms: true } },
  seasons: { select: { name: true, firstNight: true, lastNight: true, nightlyPrice: true } },
} as const;

const dateString = (value: Date) => value.toISOString().slice(0, 10);
const nextDay = (date: string) => dateString(new Date(Date.parse(date) + 86_400_000));

/**
 * The listing with its prices, or a refusal: not this organization's, or not accommodation. One
 * not published does not exist for guests, whatever else is wrong with it.
 */
async function readListing(
  db: Tx | PrismaClient,
  organizationId: string,
  serviceId: string,
  by: BookingChannel['kind'] = 'STAFF',
) {
  const row = await db.service.findFirst({
    where: { id: serviceId, organizationId },
    select: SERVICE_SELECT,
  });
  if (!row || (by === 'GUEST' && row.status !== 'PUBLISHED')) {
    throw new DomainError('NOT_FOUND', NOT_FOUND);
  }
  if (row.kind !== 'ACCOMMODATION') throw new DomainError('BAD_REQUEST', NOT_ACCOMMODATION);
  if (by === 'GUEST' && row.confirmationMode !== 'INSTANT') {
    throw new DomainError('CONFLICT', STAY_NOT_ONLINE);
  }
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
    needsDeposit: needsDepositOnline({
      placeType: listingDetailsSchema.parse(row.listingDetails).placeType,
      hasRooms: row._count.houseRooms > 0,
    }),
    checkInMinute,
    checkOutMinute,
    depositPercent: row.depositPercent,
    /** Kept on the booking only where a deposit is asked for (booking_stay_check). */
    refundDays: row.depositPercent === null ? null : row.refundDays,
  };
}

/** The stay's nights that are closed (decision 8). */
async function closedNights(
  db: Tx | PrismaClient,
  organizationId: string,
  serviceId: string,
  { checkIn, checkOut }: StayDates,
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

/** A hold, and whether an online booking not paid yet has it. */
type OnlineHold = Hold & { unpaid: boolean };

/** The listing's rooms (a house's: every room in it) and what holds them, not over at `from`. */
async function roomsOf(
  db: Tx | PrismaClient,
  organizationId: string,
  serviceId: string,
  links: ListingLinks,
  from: Date,
): Promise<{ isHouse: boolean; units: string[]; holds: OnlineHold[] }> {
  const isHouse = links.roomIds.length > 0;
  const unitsOf = isHouse ? links.roomIds : [serviceId];
  const units = await unitIds(db, organizationId, unitsOf);
  const holds = await openHolds(db, organizationId, unitsOf, from);
  const unpaid = await db.booking.findMany({
    where: {
      organizationId,
      status: 'PENDING',
      id: { in: [...new Set(holds.flatMap((h) => h.bookingId ?? []))] },
    },
    select: { id: true },
  });
  const ids = new Set(unpaid.map((b) => b.id));
  return {
    isHouse,
    units,
    holds: holds.map((h) => ({ ...h, unpaid: h.bookingId !== null && ids.has(h.bookingId) })),
  };
}

/**
 * Rooms one more unpaid online booking may take on a night: unpaid ones together have at most half
 * of the rooms not out of use, rounded up (holdLimit, ADR-0005). A house counts as one item (owner,
 * 2026-12-29), so it may be held whenever it is free.
 */
function unpaidLeft(
  { isHouse, units, holds }: Awaited<ReturnType<typeof roomsOf>>,
  from: number,
  to: number,
): number {
  if (isHouse) return freeOver(true, units.length, holds, from, to);
  const of = (which: (h: OnlineHold) => boolean) => mostHeld(holds.filter(which), from, to);
  const working = Math.max(0, units.length - of((h) => h.outageId !== null));
  return Math.max(0, holdLimit(working) - of((h) => h.unpaid));
}

/** The organization's local date and the minutes after its midnight. */
function localNow(now: Date, timezone: string): { date: string; minute: number } {
  const local = toLocal(now, timezone);
  const [hour = 0, minute = 0] = local.time.split(':').map(Number);
  return { date: local.date, minute: hour * 60 + minute };
}

/** Each night's local midnights. */
function nightWindows({ checkIn, checkOut }: StayDates, timezone: string) {
  const at = (date: string) => startOfLocalDay(date, timezone).getTime();
  const dates = [...stayNights(checkIn, checkOut), checkOut];
  return dates.slice(0, -1).map((night, i) => ({ night, from: at(night), to: at(dates[i + 1]!) }));
}

/**
 * Published accommodation's nights for guests to pick from (board StayWebsite), for one room. A
 * read only: the booking checks again under the lock.
 */
export async function publicStayNights(
  db: PrismaClient,
  organization: BookingOrganization,
  serviceId: string,
  query: z.output<typeof publicStayNightsQuerySchema>,
): Promise<PublicStayNight[]> {
  const { id: organizationId, timezone } = organization;
  const listing = await readListing(db, organizationId, serviceId, 'GUEST');
  const now = new Date();
  const today = localNow(now, timezone);
  // Before any date arithmetic, which fails past the year 9999.
  const last = dateString(
    new Date(Date.parse(today.date) + (SCHEDULE_AHEAD_MAX_DAYS + 1) * 86_400_000),
  );
  const nights = { checkIn: query.from, checkOut: query.to < last ? nextDay(query.to) : last };
  if (query.from >= last) throw new DomainError('BAD_REQUEST', STAY_TOO_FAR_AHEAD);
  const { rooms, closed } = await db.$transaction(
    async (tx) => ({
      rooms: await roomsOf(
        tx,
        organizationId,
        serviceId,
        await listingLinks(tx, organizationId, serviceId),
        now,
      ),
      closed: new Set(await closedNights(tx, organizationId, serviceId, nights)),
    }),
    { isolationLevel: 'RepeatableRead' },
  );
  return nightWindows(nights, timezone).map(({ night, from, to }) => {
    const free = freeOver(rooms.isHouse, rooms.units.length, rooms.holds, from, to);
    const open = canCheckInOn(night, today, listing.checkInMinute, 'GUEST') && !closed.has(night);
    if (!open || free === 0) return { night, state: 'TAKEN' };
    if (listing.depositPercent !== null && unpaidLeft(rooms, from, to) === 0) {
      return { night, state: 'HELD' };
    }
    return {
      night,
      state: free === 1 && rooms.units.length > 1 && !rooms.isHouse ? 'LAST' : 'FREE',
    };
  });
}

/**
 * The listing, price and deposit of a stay `by` staff or a guest may book, or a refusal: whether
 * it can start then, its limits and its closed nights. What is free is checked apart.
 */
async function pricedStay(
  db: Tx | PrismaClient,
  organization: BookingOrganization,
  channel: StayChannel,
  input: CreateStayBookingInput,
) {
  const by = channel.kind;
  const listing = await readListing(db, organization.id, input.serviceId, by);
  if (listing.status === 'ARCHIVED') throw new DomainError('CONFLICT', STAY_ARCHIVED);
  const today = localNow(new Date(), organization.timezone);
  if (!canCheckInOn(input.checkIn, today, listing.checkInMinute, by)) {
    throw new DomainError(
      'CONFLICT',
      input.checkIn === today.date
        ? stayTonightMessage(listing.checkInMinute)
        : STAY_CHECK_IN_PASSED,
    );
  }
  if (nightCount(today.date, input.checkIn) > SCHEDULE_AHEAD_MAX_DAYS) {
    throw new DomainError('BAD_REQUEST', STAY_TOO_FAR_AHEAD);
  }
  const priced = priceStay(listing.config, input, {
    override: input.priceOverride,
    ...(by === 'GUEST' && { maxNights: STAY_ONLINE_NIGHTS_MAX }),
  });
  if (!priced.ok) throw new DomainError('BAD_REQUEST', priced.message);
  const closed = await closedNights(db, organization.id, input.serviceId, input);
  if (closed.length > 0) {
    // Guests are not told why a night can't be booked.
    throw new DomainError('CONFLICT', by === 'GUEST' ? STAY_TAKEN : stayClosedMessage(closed));
  }
  // As for tours and rentals: guests pay it online, and staff bookings take none (ADR-0005).
  const depositAmount =
    by === 'GUEST' ? depositFor(priced.price.priceAmount, listing.depositPercent) : null;
  if (by === 'GUEST' && listing.needsDeposit && depositAmount === null) {
    throw new DomainError('CONFLICT', STAY_NOT_ONLINE);
  }
  const { shown } = channel;
  if (
    shown &&
    (shown.totalAmount !== priced.price.totalAmount ||
      shown.depositAmount !== depositAmount ||
      shown.refundDays !== listing.refundDays)
  ) {
    throw new DomainError('CONFLICT', STAY_PRICE_CHANGED);
  }
  return { listing, price: priced.price, depositAmount };
}

/** Refuses a stay whose rooms are not free, or, for an unpaid booking, not open to one. */
function checkFree(
  rooms: Awaited<ReturnType<typeof roomsOf>>,
  input: CreateStayBookingInput,
  timezone: string,
  unpaid: boolean,
): { from: number; to: number } {
  const windows = nightWindows(input, timezone);
  const period = { from: windows[0]!.from, to: windows.at(-1)!.to };
  const free = freeOver(rooms.isHouse, rooms.units.length, rooms.holds, period.from, period.to);
  if (free < input.rooms) {
    throw new DomainError(
      'CONFLICT',
      rooms.isHouse ? HOUSE_NOT_FREE : stayFreeMessage(free, input.rooms),
    );
  }
  if (unpaid && windows.some((w) => unpaidLeft(rooms, w.from, w.to) < input.rooms)) {
    throw new DomainError('CONFLICT', STAY_HELD);
  }
  return period;
}

/** Rooms for a stay: those free for all of it, or stays not started move to make space. */
async function takeRooms(
  tx: Tx,
  organizationId: string,
  { isHouse, units, holds }: Awaited<ReturnType<typeof roomsOf>>,
  wanted: { count: number; from: number; to: number },
  now: Date,
): Promise<string[]> {
  if (isHouse) return units;
  const fit = placeUnits(units, holds, wanted, now.getTime());
  if (!fit) throw new Error('Stays could not be fitted, though enough rooms are free');
  await moveHolds(tx, organizationId, holds, fit.moves);
  return fit.units;
}

interface StayDepositDraft {
  draft: DepositDraft;
  percent: number;
  refundDays: number | null;
}
type StayDepositPlan = DepositPlan & Pick<StayDepositDraft, 'refundDays'>;

/**
 * For a guest's booking that takes a deposit: its amount and the booking's id and reference, read
 * before a checkout opens, so a refused guest leaves none behind. The insert checks everything
 * again under the lock. Null when there is no deposit.
 */
async function draftStayDeposit(
  db: PrismaClient,
  organization: BookingOrganization,
  channel: StayChannel,
  input: CreateStayBookingInput,
): Promise<StayDepositDraft | null> {
  const { listing, price, depositAmount } = await pricedStay(db, organization, channel, input);
  const percent = listing.depositPercent;
  if (depositAmount === null || percent === null) return null;
  const links = await listingLinks(db, organization.id, input.serviceId);
  const rooms = await roomsOf(db, organization.id, input.serviceId, links, new Date());
  const { from, to } = checkFree(rooms, input, organization.timezone, true);
  await checkUnpaidRentals(db, organization.id, input.guest);
  const startsAt = new Date(from);
  await checkHoldCooldown(
    db,
    organization.id,
    {
      // A house and its rooms close each other, so an unpaid hold on either counts for both.
      serviceIds: [input.serviceId, ...links.roomIds, ...(links.houseId ? [links.houseId] : [])],
      startsAt,
      endsAt: new Date(to),
    },
    input.guest,
  );
  return {
    percent,
    refundDays: listing.refundDays,
    draft: {
      bookingId: randomUUID(),
      reference: newReference(),
      amount: depositAmount,
      serviceName: price.serviceName,
      startsAt: new Date(from + listing.checkInMinute * 60_000),
    },
  };
}

async function insertStayBooking(
  tx: Tx,
  organization: BookingOrganization,
  channel: StayChannel,
  input: CreateStayBookingInput,
  deposit: StayDepositPlan | null,
): Promise<BookingDetail> {
  const actorId = channel.kind === 'STAFF' ? channel.actorId : null;
  const links = await lockListing(tx, organization.id, input.serviceId);
  if (!links) throw new DomainError('NOT_FOUND', NOT_FOUND);
  // All read under the lock: closing a night, editing the listing and other bookings wait for it.
  const { listing, price, depositAmount } = await pricedStay(tx, organization, channel, input);
  if (depositAmount !== null && deposit === null) {
    throw new DomainError('CONFLICT', DEPOSIT_UNAVAILABLE_MESSAGE);
  }
  if (
    deposit !== null &&
    (depositAmount !== deposit.amount || listing.refundDays !== deposit.refundDays)
  ) {
    throw new DomainError('CONFLICT', STAY_PRICE_CHANGED);
  }
  const now = new Date();
  if (deposit) {
    await lockUnpaidRentals(tx, organization.id);
    await checkUnpaidRentals(tx, organization.id, input.guest);
  }
  const rooms = await roomsOf(tx, organization.id, input.serviceId, links, now);
  const period = checkFree(rooms, input, organization.timezone, deposit !== null);
  const startsAt = new Date(period.from);
  const endsAt = new Date(period.to);
  const units = await takeRooms(tx, organization.id, rooms, { count: input.rooms, ...period }, now);
  const status = deposit ? 'PENDING' : 'CONFIRMED';
  const holdExpiresAt = deposit ? new Date(now.getTime() + BOOKING_HOLD_MINUTES * 60_000) : null;

  const booking = await tx.booking.create({
    data: {
      ...(deposit ? { id: deposit.bookingId } : {}),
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
      reference: deposit ? deposit.reference : newReference(),
      // As for tours: confirmed when saved, unless a deposit is to be paid online (ADR-0005).
      status,
      holdExpiresAt,
      depositAmount,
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
        create: { fromStatus: null, toStatus: status, changedById: actorId },
      },
    },
    select: { id: true },
  });
  await insertHolds(tx, organization.id, input.serviceId, booking.id, units, {
    startsAt,
    endsAt,
  });
  if (deposit && holdExpiresAt) {
    await createDepositAttempt(tx, organization, booking.id, deposit, holdExpiresAt);
  }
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

/** Saves the booking, trying again while other bookings of the same rooms are in the way. */
async function saveStay(
  db: PrismaClient,
  organization: BookingOrganization,
  channel: StayChannel,
  input: CreateStayBookingInput,
  deposit: StayDepositPlan | null,
): Promise<BookingDetail> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await db.$transaction((tx) =>
        insertStayBooking(tx, organization, channel, input, deposit),
      );
    } catch (err) {
      const busy = err instanceof BookingsBusyError || isDeadlock(err);
      // A deposit's reference is on its checkout already, so only one made here can change.
      const sameReference = deposit === null && isUniqueViolation(err, 'reference');
      if (attempt < ATTEMPTS && (busy || sameReference)) {
        if (busy) await new Promise((resolve) => setTimeout(resolve, 100 * attempt));
        continue;
      }
      // Every path locks the listing first, so an overlap is the database's backstop speaking.
      if (busy || isOverlapViolation(err)) throw new DomainError('CONFLICT', STAY_TAKEN);
      throw err;
    }
  }
}

/**
 * Books an accommodation's rooms for some nights: confirmed when saved, or for a guest whose
 * listing takes a deposit, held while they pay it (ADR-0005). Priced from the listing as it is
 * now and kept at that price. A request repeating an idempotency key gets the booking that key
 * already made (`replayed: true`); a repeated key with a different request is refused (409).
 */
export async function createStayBooking(
  db: PrismaClient,
  organization: BookingOrganization,
  channel: StayChannel,
  input: CreateStayBookingInput,
): Promise<{ booking: BookingDetail; replayed: boolean }> {
  if (
    channel.kind === 'GUEST' &&
    (input.source !== 'ONLINE' || input.priceOverride || input.rooms !== 1)
  ) {
    throw new DomainError('BAD_REQUEST', 'Guests book one room online, at the listed price.');
  }
  if (channel.kind === 'STAFF' && input.source === 'ONLINE') {
    throw new DomainError('BAD_REQUEST', 'Only the public booking page makes online bookings.');
  }
  const earlier = await replayOf(db, organization, input);
  if (earlier) return { booking: earlier, replayed: true };

  let place: HoldPlace | undefined;
  let opened: StayDepositPlan | null = null;
  try {
    if (channel.kind === 'GUEST') {
      // The checkout opens first, so nothing is held while the gateway is down, as for rentals.
      const drafted = await draftStayDeposit(db, organization, channel, input);
      if (drafted) {
        if (!channel.checkout) throw new DomainError('CONFLICT', DEPOSIT_UNAVAILABLE_MESSAGE);
        place = await channel.reserveHold?.();
        const checkout: CreatedCheckout = await channel.checkout.start(drafted.draft);
        opened = {
          ...drafted.draft,
          percent: drafted.percent,
          refundDays: drafted.refundDays,
          checkout,
          provider: channel.checkout.provider,
        };
      }
    }
    const booking = await saveStay(db, organization, channel, input, opened);
    place?.keep(booking.id);
    return { booking, replayed: false };
  } catch (err) {
    // The commit may have succeeded with only its answer lost: then the checkout is the
    // booking's and must stay open.
    const saved =
      opened !== null &&
      (await db.payment.count({
        where: { provider: opened.provider, providerReference: opened.checkout.id },
      })) > 0;
    if (saved && opened) place?.keep(opened.bookingId);
    else place?.release();
    if (opened && !saved && channel.kind === 'GUEST') {
      await channel.checkout?.abandon(opened.checkout.id);
    }
    // The same key may have booked meanwhile, taking the last room: its booking is the answer.
    const made = await replayOf(db, organization, input);
    if (made) return { booking: made, replayed: true };
    throw err;
  }
}

/**
 * Takes an expired stay's rooms again when its deposit is paid late, by the rules of a guest's new
 * booking: still published, the check-in not passed, no night closed, and as many rooms free. For
 * a house, only while it holds as many rooms as were sold. Null when they cannot be taken.
 * Otherwise the caller, which holds the booking's lock, confirms the booking and then calls
 * `hold`: rooms are held only for a pending or confirmed booking.
 */
export async function retakeStay(
  tx: Tx,
  organizationId: string,
  bookingId: string,
): Promise<{ hold: () => Promise<void> } | null> {
  const booking = await tx.booking.findFirstOrThrow({
    where: { id: bookingId, organizationId },
    select: {
      rentalServiceId: true,
      rentalStartsAt: true,
      rentalEndsAt: true,
      rentalUnitCount: true,
    },
  });
  const { rentalServiceId: serviceId, rentalStartsAt: startsAt, rentalEndsAt: endsAt } = booking;
  const count = booking.rentalUnitCount;
  if (serviceId === null || startsAt === null || endsAt === null || count === null) return null;
  const links = await lockListing(tx, organizationId, serviceId);
  if (!links) return null;
  const { timezone } = await tx.organization.findUniqueOrThrow({
    where: { id: organizationId },
    select: { timezone: true },
  });
  const now = new Date();
  const stay = {
    checkIn: toLocal(startsAt, timezone).date,
    checkOut: toLocal(endsAt, timezone).date,
  };
  const { status, checkInMinute } = await readListing(tx, organizationId, serviceId);
  if (status !== 'PUBLISHED') return null;
  if (!canCheckInOn(stay.checkIn, localNow(now, timezone), checkInMinute, 'GUEST')) return null;
  if ((await closedNights(tx, organizationId, serviceId, stay)).length > 0) return null;
  const rooms = await roomsOf(tx, organizationId, serviceId, links, now);
  const period = { from: startsAt.getTime(), to: endsAt.getTime() };
  const free = freeOver(rooms.isHouse, rooms.units.length, rooms.holds, period.from, period.to);
  if (rooms.isHouse ? free === 0 || rooms.units.length !== count : free < count) return null;
  return {
    hold: async () => {
      const units = await takeRooms(tx, organizationId, rooms, { count, ...period }, now);
      await insertHolds(tx, organizationId, serviceId, bookingId, units, { startsAt, endsAt });
    },
  };
}
