import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@agova/db';
import type { CreatedCheckout } from '@agova/payments';
import { checkRental, depositFor, priceRental, type RentalService } from '@agova/booking';
import {
  BOOKING_HOLD_MINUTES,
  SCHEDULE_AHEAD_MAX_DAYS,
  type BookingDetail,
  type BookingSource,
  type PublicRentalAvailabilityResponse,
  type RentalAvailability,
  type RentalDays,
  type RentalOutage,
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
import { inboxKey } from '../inbox';
import {
  checkHoldCooldown,
  createDepositAttempt,
  DEPOSIT_UNAVAILABLE_MESSAGE,
  holdLimit,
  isUniqueViolation,
  loadDetail,
  lockRentalOf,
  newReference,
  phoneKey,
  type BookingChannel,
  type BookingOrganization,
  type DepositDraft,
  type DepositPlan,
  type HoldPlace,
  type Tx,
} from './bookings';

// Rental bookings (ADR-0021): a booking holds some of a rental's hidden numbered units for its
// period. Allocation runs in one transaction: lock the rental's service row FOR NO KEY UPDATE,
// pick the lowest-numbered units with no overlapping hold, insert the booking and its holds. The
// lock makes concurrent bookings of one rental choose one after another; the exclusion
// constraint `rental_hold_no_overlap` is the backstop, and its violation (SQLSTATE 23P01) is
// answered as "taken". Periods are local to the organization's timezone and stored as UTC.

/** A new rental booking: the staff request, or a guest's mapped to it (source ONLINE). */
export type CreateRentalBookingInput = Omit<
  z.output<typeof createRentalBookingRequestSchema>,
  'source'
> & { source: BookingSource };
export type RentalAvailabilityInput = z.output<typeof rentalAvailabilityQuerySchema>;

const RENTAL_NOT_FOUND = 'Rental not found';
export const RENTAL_PICKUP_PASSED = 'This pick-up time has passed. Pick a later time.';
export const RENTAL_TOO_FAR_AHEAD = `Pick a date within ${SCHEDULE_AHEAD_MAX_DAYS} days.`;
export const RENTAL_DATE_CLOSED =
  'The rental is closed for pick-ups on this date. Please choose another date.';
export const RENTAL_TAKEN =
  'Another booking has just taken these items. Check what is free and try again.';
export const RENTAL_ARCHIVED = 'This service is archived. Publish it again to book it.';

export const RENTAL_PRICE_CHANGED =
  'The price of this rental just changed. Please check it and book again.';
/** Rentals have no "confirm each booking" setting (decision 5): one is never a request. */
export const RENTAL_NOT_ONLINE = 'This rental is booked with the business. Please contact them.';

/** What a guest is told when fewer items are left for unpaid holds than they ask for. */
export function rentalOnlineMessage(left: number): string {
  return left > 0
    ? `Only ${left} can be booked online for this time right now. Please book fewer or contact the business.`
    : 'None can be booked online for this time right now. Please try again later or contact the business.';
}

/**
 * One online booking without a deposit takes at most half of a rental's items, rounded up, as
 * unpaid holds do (owner decision, 2026-12-24): one request cannot take every item for a month.
 */
export function rentalShareMessage(most: number): string {
  return `One online booking takes at most ${most} of these. Please book fewer or contact the business.`;
}

/**
 * Unpaid bookings of rentals and accommodation together one guest may have at a business at once
 * (owner decision, 2026-12-24).
 */
export const UNPAID_RENTALS_PER_GUEST = 2;
export const UNPAID_RENTALS_MESSAGE = `You already have ${UNPAID_RENTALS_PER_GUEST} unpaid bookings with these contact details. Pay for one of them, or try again in ${BOOKING_HOLD_MINUTES} minutes.`;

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
  // Before any date arithmetic, which fails past the year 9999; checkPickupTime is exact.
  const latest = new Date(Date.now() + (SCHEDULE_AHEAD_MAX_DAYS + 2) * 86_400_000);
  if (date > latest.toISOString().slice(0, 10)) {
    throw new DomainError('BAD_REQUEST', RENTAL_TOO_FAR_AHEAD);
  }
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
  db: Tx | PrismaClient,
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
  id: true,
  kind: true,
  name: true,
  status: true,
  confirmationMode: true,
  depositPercent: true,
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

/**
 * The rental as `channel` may book it, or a refusal. A rental not published does not exist for
 * guests, whatever else is wrong with it.
 */
async function bookableRental(
  db: Tx | PrismaClient,
  organizationId: string,
  serviceId: string,
  channel: 'STAFF' | 'GUEST',
) {
  const service = await db.service.findFirst({
    where: { id: serviceId, organizationId },
    select: RENTAL_SERVICE_SELECT,
  });
  if (!service || (channel === 'GUEST' && service.status !== 'PUBLISHED')) {
    throw new DomainError('NOT_FOUND', RENTAL_NOT_FOUND);
  }
  if (service.kind !== 'RENTAL') throw new DomainError('BAD_REQUEST', NOT_A_RENTAL);
  if (service.status === 'ARCHIVED') throw new DomainError('CONFLICT', RENTAL_ARCHIVED);
  if (channel === 'GUEST' && service.confirmationMode !== 'INSTANT') {
    throw new DomainError('CONFLICT', RENTAL_NOT_ONLINE);
  }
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
  return { service, config };
}
type BookableRental = Awaited<ReturnType<typeof bookableRental>>;

/** Refuses a pick-up that has passed or is too far ahead. */
function checkPickupTime(startsAt: Date, now: Date): void {
  if (startsAt <= now) throw new DomainError('CONFLICT', RENTAL_PICKUP_PASSED);
  if (startsAt.getTime() > now.getTime() + SCHEDULE_AHEAD_MAX_DAYS * 86_400_000) {
    throw new DomainError('BAD_REQUEST', RENTAL_TOO_FAR_AHEAD);
  }
}

/**
 * No pick-ups on a closed date; a rental may run across or end on one (ADR-0021 decision 5, owner
 * decision 2026-12-23).
 */
async function checkPickupDate(
  db: Tx | PrismaClient,
  organization: BookingOrganization,
  service: BookableRental['service'],
  startsAt: Date,
): Promise<void> {
  const open = await isDateOpen(
    db,
    organization.id,
    { id: service.id, kind: 'RENTAL', operatingWeekdays: service.operatingWeekdays },
    startsAt,
    organization.timezone,
  );
  if (!open) throw new DomainError('CONFLICT', RENTAL_DATE_CLOSED);
}

/**
 * A rental's items not out of use at any time in a period (ADR-0021 decision 16): what the shares
 * guests may take online are counted from.
 */
async function workingItems(
  db: Tx | PrismaClient,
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
        WHERE h."unitId" = u.id AND h."outageId" IS NOT NULL
          AND h.period && tstzrange(${from}, ${to}, '[)'))`;
  return row?.n ?? 0;
}

/**
 * Items unpaid holds may still take for a period: as for a departure's seats, unpaid bookings
 * together take at most half of a rental's working items, rounded up (holdLimit, ADR-0005). An item held
 * unpaid at any time in the period counts.
 */
async function unpaidHoldsLeft(
  db: Tx | PrismaClient,
  organizationId: string,
  serviceId: string,
  from: Date,
  to: Date,
): Promise<number> {
  const [row] = await db.$queryRaw<{ held: number }[]>`
    SELECT count(DISTINCT h."unitId")::int AS held FROM rental_hold h
    JOIN booking b ON b.id = h."bookingId"
    WHERE h."organizationId" = ${organizationId}::uuid AND h."serviceId" = ${serviceId}::uuid
      AND b.status = 'PENDING' AND h.period && tstzrange(${from}, ${to}, '[)')`;
  const items = await workingItems(db, organizationId, serviceId, from, to);
  return Math.max(0, holdLimit(items) - (row?.held ?? 0));
}

/**
 * Refuses another unpaid booking of a rental or a room to a phone number or inbox that has as many as it may.
 * The few unpaid ones are compared here, with the cooldown's keys. In a transaction the caller
 * holds lockUnpaidRentals, so bookings of different rentals at once cannot pass together.
 */
export async function checkUnpaidRentals(
  db: Tx | PrismaClient,
  organizationId: string,
  guest: { phone: string; email?: string | null | undefined },
): Promise<void> {
  const unpaid = await db.booking.findMany({
    where: { organizationId, status: 'PENDING', rentalServiceId: { not: null } },
    select: { guestPhone: true, guestEmail: true },
  });
  const phone = phoneKey(guest.phone);
  const inbox = guest.email ? inboxKey(guest.email.trim()) : null;
  const same = unpaid.filter(
    (b) =>
      (phone !== '' && phoneKey(b.guestPhone) === phone) ||
      (inbox !== null && b.guestEmail !== null && inboxKey(b.guestEmail.trim()) === inbox),
  );
  if (same.length >= UNPAID_RENTALS_PER_GUEST) {
    throw new DomainError('CONFLICT', UNPAID_RENTALS_MESSAGE);
  }
}

/** One at a time per business, taken after the rental's own lock and held to the commit. */
export async function lockUnpaidRentals(tx: Tx, organizationId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`unpaid-rentals:${organizationId}`}, 0))`;
}

/**
 * Holds units for a booking's period: the last step of taking them, under the rental's lock. Each
 * hold also names whose unit it is: an entire house's booking holds its rooms' (ADR-0022).
 */
export async function insertHolds(
  tx: Tx,
  organizationId: string,
  serviceId: string,
  bookingId: string,
  units: string[],
  period: Pick<RentalPeriod, 'startsAt' | 'endsAt'>,
): Promise<void> {
  const holdIds = units.map(() => randomUUID());
  await tx.$executeRaw`
    INSERT INTO rental_hold (id, "organizationId", "serviceId", "unitServiceId", "bookingId",
      "unitId", period)
    SELECT h.id, ${organizationId}::uuid, ${serviceId}::uuid, u."serviceId", ${bookingId}::uuid,
      u.id, tstzrange(${period.startsAt}, ${period.endsAt}, '[)')
    FROM unnest(${holdIds}::uuid[], ${units}::uuid[]) AS h(id, unit)
      JOIN rental_unit u ON u.id = h.unit AND u."organizationId" = ${organizationId}::uuid`;
}

/**
 * What is free of a published rental for a period a guest could book (the public booking page).
 * A read only: the booking checks again under the lock.
 */
export async function publicRentalAvailability(
  db: PrismaClient,
  organization: BookingOrganization,
  serviceId: string,
  query: RentalAvailabilityInput,
): Promise<PublicRentalAvailabilityResponse['availability']> {
  const { service, config } = await bookableRental(db, organization.id, serviceId, 'GUEST');
  const period = rentalPeriod(
    query.date,
    query.startTime,
    query.unit,
    query.length,
    organization.timezone,
  );
  checkPickupTime(period.startsAt, new Date());
  const checked = checkRental(config, {
    unit: query.unit,
    length: query.length,
    count: 1,
    guests: 1,
    startMinute: period.startMinute,
  });
  if (!checked.ok) throw new DomainError('BAD_REQUEST', checked.message);
  await checkPickupDate(db, organization, service, period.startsAt);
  const { startsAt, endsAt } = period;
  const free = await countFree(db, organization.id, serviceId, startsAt, endsAt);
  const onlineFree =
    service.depositPercent === null
      ? Math.min(
          free,
          holdLimit(await workingItems(db, organization.id, serviceId, startsAt, endsAt)),
        )
      : Math.min(free, await unpaidHoldsLeft(db, organization.id, serviceId, startsAt, endsAt));
  return {
    startsAt: startsAt.toISOString(),
    endsAt: endsAt.toISOString(),
    returnDate: period.returnDate,
    returnTime: period.returnTime,
    free,
    onlineFree,
  };
}

/** The rental, its price and its deposit for a booking request, or a refusal. */
async function pricedRental(
  db: Tx | PrismaClient,
  organization: BookingOrganization,
  channel: BookingChannel,
  input: CreateRentalBookingInput,
  period: RentalPeriod,
) {
  const { service, config } = await bookableRental(
    db,
    organization.id,
    input.serviceId,
    channel.kind,
  );
  checkPickupTime(period.startsAt, new Date());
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
  if (!priced.ok) {
    // Guests are told what is free, never how many items there are.
    if (channel.kind === 'GUEST' && priced.refusal === 'TOO_MANY_ITEMS') {
      const { startsAt, endsAt } = period;
      const free = await countFree(db, organization.id, input.serviceId, startsAt, endsAt);
      throw new DomainError('CONFLICT', rentalFreeMessage(free, input.count));
    }
    throw new DomainError('BAD_REQUEST', priced.message);
  }
  await checkPickupDate(db, organization, service, period.startsAt);
  // Guests pay the deposit online; staff bookings are confirmed at once and take none, as for
  // tours (ADR-0005; owner decision 2026-12-23).
  const depositAmount =
    channel.kind === 'GUEST' ? depositFor(priced.price.priceAmount, service.depositPercent) : null;
  return {
    price: priced.price,
    percent: service.depositPercent,
    depositAmount,
    /** The most items one booking takes: a guest's without a deposit has a limit. */
    most:
      channel.kind === 'GUEST' && depositAmount === null
        ? holdLimit(
            await workingItems(
              db,
              organization.id,
              input.serviceId,
              period.startsAt,
              period.endsAt,
            ),
          )
        : config.itemCount,
  };
}

/**
 * For a guest's booking that takes a deposit: its amount and the booking's id and reference, read
 * outside any transaction and before a checkout opens, so a refused guest leaves none behind. The
 * insert checks everything again under the rental's lock. Null when there is no deposit.
 */
async function draftRentalDeposit(
  db: PrismaClient,
  organization: BookingOrganization,
  channel: BookingChannel,
  input: CreateRentalBookingInput,
  period: RentalPeriod,
): Promise<{ draft: DepositDraft; percent: number } | null> {
  const { price, percent, depositAmount } = await pricedRental(
    db,
    organization,
    channel,
    input,
    period,
  );
  if (depositAmount === null || percent === null) return null;
  const { startsAt, endsAt } = period;
  const free = await countFree(db, organization.id, input.serviceId, startsAt, endsAt);
  if (free < input.count) throw new DomainError('CONFLICT', rentalFreeMessage(free, input.count));
  const left = await unpaidHoldsLeft(db, organization.id, input.serviceId, startsAt, endsAt);
  if (input.count > left) throw new DomainError('CONFLICT', rentalOnlineMessage(left));
  await checkUnpaidRentals(db, organization.id, input.guest);
  await checkHoldCooldown(
    db,
    organization.id,
    { serviceIds: [input.serviceId], startsAt, endsAt },
    input.guest,
  );
  return {
    percent,
    draft: {
      bookingId: randomUUID(),
      reference: newReference(),
      amount: depositAmount,
      serviceName: price.serviceName,
      startsAt,
    },
  };
}

async function insertRentalBooking(
  tx: Tx,
  organization: BookingOrganization,
  channel: BookingChannel,
  input: CreateRentalBookingInput,
  period: RentalPeriod,
  deposit: DepositPlan | null = null,
): Promise<BookingDetail> {
  const actorId = channel.kind === 'STAFF' ? channel.actorId : null;
  if (!(await lockRentalService(tx, organization.id, input.serviceId))) {
    throw new DomainError('NOT_FOUND', RENTAL_NOT_FOUND);
  }
  // All read under the lock: closing a date, editing the rental and other bookings wait for it.
  const { price, depositAmount, most } = await pricedRental(
    tx,
    organization,
    channel,
    input,
    period,
  );
  if (depositAmount !== null && deposit === null) {
    throw new DomainError('CONFLICT', DEPOSIT_UNAVAILABLE_MESSAGE);
  }
  if (deposit !== null && depositAmount !== deposit.amount) {
    throw new DomainError('CONFLICT', RENTAL_PRICE_CHANGED);
  }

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
  if (input.count > most) throw new DomainError('CONFLICT', rentalShareMessage(most));
  if (deposit) {
    await lockUnpaidRentals(tx, organization.id);
    await checkUnpaidRentals(tx, organization.id, input.guest);
    const left = await unpaidHoldsLeft(
      tx,
      organization.id,
      input.serviceId,
      period.startsAt,
      period.endsAt,
    );
    if (input.count > left) throw new DomainError('CONFLICT', rentalOnlineMessage(left));
  }
  const status = deposit ? 'PENDING' : 'CONFIRMED';
  const holdExpiresAt = deposit ? new Date(Date.now() + BOOKING_HOLD_MINUTES * 60_000) : null;
  const booking = await tx.booking.create({
    data: {
      ...(deposit ? { id: deposit.bookingId } : {}),
      organizationId: organization.id,
      rentalServiceId: input.serviceId,
      rentalStartsAt: period.startsAt,
      rentalEndsAt: period.endsAt,
      rentalUnitCount: input.count,
      rentalPeriodUnit: input.unit,
      idempotencyKey: input.idempotencyKey,
      reference: deposit ? deposit.reference : newReference(),
      status,
      holdExpiresAt,
      depositAmount,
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
        create: { fromStatus: null, toStatus: status, changedById: actorId },
      },
    },
    select: { id: true },
  });
  await insertHolds(tx, organization.id, input.serviceId, booking.id, units, period);
  if (deposit && holdExpiresAt) {
    await createDepositAttempt(tx, organization, booking.id, deposit, holdExpiresAt);
  }
  return loadDetail(tx, organization, booking.id);
}

/**
 * Takes an expired rental booking's items again when its deposit is paid late, if as many are
 * still free, the rental is still published, the pick-up has not passed and its date is not
 * closed: the rules of a guest's new booking.
 * Null when they cannot be taken. Otherwise the caller, which holds the booking's lock, confirms
 * the booking and then calls `hold`: units are held only for a pending or confirmed booking.
 */
export async function retakeRental(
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
  await lockRentalOf(tx, organizationId, { rentalServiceId: serviceId });
  if (startsAt <= new Date()) return null;
  const { timezone } = await tx.organization.findUniqueOrThrow({
    where: { id: organizationId },
    select: { timezone: true },
  });
  const { operatingWeekdays, status } = await tx.service.findFirstOrThrow({
    where: { id: serviceId, organizationId },
    select: { operatingWeekdays: true, status: true },
  });
  // Archived meanwhile: guests can no longer book it, so the deposit is owed back (owner
  // decision, 2026-12-24).
  if (status !== 'PUBLISHED') return null;
  const open = await isDateOpen(
    tx,
    organizationId,
    { id: serviceId, kind: 'RENTAL', operatingWeekdays },
    startsAt,
    timezone,
  );
  if (!open) return null;
  const units = await freeUnits(tx, organizationId, serviceId, startsAt, endsAt, count);
  if (units.length < count) return null;
  return {
    hold: () => insertHolds(tx, organizationId, serviceId, bookingId, units, { startsAt, endsAt }),
  };
}

/**
 * Creates a booking of a rental's items for a period (ADR-0021): confirmed when saved, or for a
 * guest whose rental takes a deposit, held while they pay it (ADR-0005). It is priced from the
 * rental as it is now (packages/booking) and kept at that price. A request repeating an idempotency key gets the booking that key already made (`replayed: true`); a
 * repeated key with a different request is refused (409).
 */
export async function createRentalBooking(
  db: PrismaClient,
  organization: BookingOrganization,
  channel: BookingChannel,
  input: CreateRentalBookingInput,
): Promise<{ booking: BookingDetail; replayed: boolean }> {
  if (channel.kind === 'GUEST' && (input.source !== 'ONLINE' || input.priceOverride)) {
    throw new DomainError('BAD_REQUEST', 'Guests book online, at the listed price.');
  }
  if (channel.kind === 'STAFF' && input.source === 'ONLINE') {
    throw new DomainError('BAD_REQUEST', 'Only the public booking page makes online bookings.');
  }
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

  // A deposit: the checkout opens first, so nothing is held while the gateway is down, and the
  // booking is saved with it in one transaction, as for tours (createBooking).
  let draft: Awaited<ReturnType<typeof draftRentalDeposit>> = null;
  let place: HoldPlace | undefined;
  if (channel.kind === 'GUEST') {
    try {
      draft = await draftRentalDeposit(db, organization, channel, input, period);
      if (draft && channel.checkout) place = await channel.reserveHold?.();
    } catch (err) {
      // The same key may have booked meanwhile, taking the last items: its booking is the answer.
      const made = await replay();
      if (made) return made;
      throw err;
    }
  }
  if (draft) {
    if (channel.kind !== 'GUEST' || !channel.checkout) {
      throw new DomainError('CONFLICT', DEPOSIT_UNAVAILABLE_MESSAGE);
    }
    let checkout: CreatedCheckout;
    try {
      checkout = await channel.checkout.start(draft.draft);
    } catch (err) {
      place?.release();
      throw err;
    }
    const plan: DepositPlan = {
      ...draft.draft,
      percent: draft.percent,
      checkout,
      provider: channel.checkout.provider,
    };
    try {
      const booking = await db.$transaction((tx) =>
        insertRentalBooking(tx, organization, channel, input, period, plan),
      );
      place?.keep(booking.id);
      return { booking, replayed: false };
    } catch (err) {
      // The commit may have succeeded with only its answer lost: then the checkout is the
      // booking's and must stay open.
      const saved = await db.payment.count({
        where: { provider: plan.provider, providerReference: checkout.id },
      });
      if (saved === 0) {
        place?.release();
        await channel.checkout.abandon(checkout.id);
      } else {
        place?.keep(draft.draft.bookingId);
      }
      const made = await replay();
      if (made) return made;
      if (isOverlapViolation(err)) throw new DomainError('CONFLICT', RENTAL_TAKEN);
      throw err;
    }
  }

  for (let attempt = 1; ; attempt++) {
    try {
      const booking = await db.$transaction((tx) =>
        insertRentalBooking(tx, organization, channel, input, period),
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
export function busiest(intervals: { from: number; to: number }[]): number {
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

/** A unit held for a period, by a booking or an outage; no end until further notice. */
interface RentalHoldRow {
  serviceId: string;
  unitId: string;
  outageId: string | null;
  startsAt: Date;
  endsAt: Date | null;
}

export const RENTAL_OUTAGE_SELECT = {
  id: true,
  serviceId: true,
  unitCount: true,
  startsAt: true,
  endsAt: true,
  note: true,
} as const;

export function toRentalOutage(
  row: {
    id: string;
    serviceId: string;
    unitCount: number;
    startsAt: Date;
    endsAt: Date | null;
    note: string;
  },
  timeZone: string,
  now: Date,
): RentalOutage {
  const { id, serviceId, unitCount: count, startsAt, endsAt, note } = row;
  return {
    id,
    serviceId,
    count,
    state: startsAt > now ? 'PLANNED' : endsAt !== null && endsAt <= now ? 'PAST' : 'NOW',
    startsAt: startsAt.toISOString(),
    endsAt: endsAt?.toISOString() ?? null,
    startDate: toLocal(startsAt, timeZone).date,
    // An end at midnight is the end of the day before.
    lastDate: endsAt && toLocal(new Date(endsAt.getTime() - 1), timeZone).date,
    note,
  };
}

/**
 * Each rental's items day by day from `from` to `to` (ADR-0021 task 8): the fewest free at any
 * moment that day, the items out with a booking at some point that day, the most out of use at
 * once, and whether the day is closed for pick-ups; and the outages in the range. Archived rentals are left out. Holds exist only for pending and confirmed bookings,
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
  const [units, holds, closed, outages] = await Promise.all([
    db.rentalUnit.groupBy({
      by: ['serviceId'],
      where: { organizationId: organization.id, serviceId: { in: ids }, removedAt: null },
      _count: { _all: true },
    }),
    db.$queryRaw<RentalHoldRow[]>`
      SELECT h."serviceId", h."unitId", h."outageId", lower(h.period) AS "startsAt",
        upper(h.period) AS "endsAt"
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
    db.rentalOutage.findMany({
      where: {
        organizationId: organization.id,
        serviceId: { in: ids },
        startsAt: { lt: rangeEnd },
        OR: [{ endsAt: null }, { endsAt: { gt: rangeStart } }],
      },
      select: RENTAL_OUTAGE_SELECT,
      orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
    }),
  ]);
  const itemCounts = new Map(units.map((u) => [u.serviceId, u._count._all]));
  const closedSet = new Set(
    closed.map((c) => `${c.serviceId}|${c.date.toISOString().slice(0, 10)}`),
  );
  const now = new Date();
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
            outOfUse: h.outageId !== null,
            from: Math.max(h.startsAt.getTime(), w.from),
            to: Math.min(h.endsAt?.getTime() ?? Infinity, w.to),
          }))
          .filter((i) => i.to > i.from);
        return {
          date: w.date,
          free: Math.max(0, itemCount - busiest(inDay)),
          out: new Set(inDay.filter((i) => !i.outOfUse).map((i) => i.unitId)).size,
          outOfUse: busiest(inDay.filter((i) => i.outOfUse)),
          closed: closedSet.has(`${service.id}|${w.date}`),
        };
      }),
      outages: outages
        .filter((o) => o.serviceId === service.id)
        .map((o) => toRentalOutage(o, organization.timezone, now)),
    };
  });
}
