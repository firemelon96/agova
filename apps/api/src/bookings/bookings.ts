import { randomInt, randomUUID } from 'node:crypto';
import {
  ATTENDANCE_STATUSES,
  CANCELLABLE_STATUSES,
  EDITABLE_STATUSES,
  depositFor,
  paymentSummary,
  priceBooking,
  seatsFor,
} from '@agova/booking';
import type { PrismaClient } from '@agova/db';
import type { CreatedCheckout } from '@agova/payments';
import {
  BOOKING_HOLD_MINUTES,
  BOOKINGS_LIST_MAX,
  BOOKINGS_PAGE_SIZE_DEFAULT,
  REQUEST_CUTOFF_HOURS,
  REQUEST_PAY_HOURS,
  REQUEST_REPLY_HOURS,
  bookingPriceSchema,
  type Booking,
  type BookingDetail,
  type BookingSource,
  type BookingStatus,
  type Payment,
  PICK_DEPARTURE_MESSAGE,
  privateTiersSchema,
  type ServiceKind,
  withDepartureKind,
  type createBookingRequestSchema,
  type listBookingsQuerySchema,
  type updateBookingRequestSchema,
} from '@agova/validation';
import type { z } from 'zod';
import { localRange, toLocal } from '../departures/local-time';
import { checkDateOpen, departureAtStart, periodAt } from '../departures/open-dates';
import { onDeparture } from '../catalog/departure-kinds';
import { DomainError } from '../http';
import { inboxKey } from '../inbox';
import {
  PACKAGE_HELD_MESSAGE,
  heldByPackage,
  lockPackageWindow,
  packageDays,
} from './package-window';

// Bookings (ADR-0004, booking slice 1, part 5). Every query is scoped by the organization of the
// caller's membership (SAD §10.2). Seats are taken and given back here only, in the same
// transaction as the booking change, by one guarded update of the departure row: the
// departure's `seatsTaken` is always the sum of `seatsHeld` over its seat-holding bookings.

export interface BookingOrganization {
  id: string;
  timezone: string;
  currency: string;
}

/**
 * Who makes a booking: staff, as themselves, or a guest on the public booking page (ADR-0004
 * slice 2). Guests book only published services that confirm at once, never set a price, and
 * their bookings carry no creator.
 */
export type BookingChannel =
  | { kind: 'STAFF'; actorId: string }
  | {
      kind: 'GUEST';
      /** The organization's online checkout; absent when it has none (ADR-0005 rule 9). */
      checkout?: GuestCheckout;
      /** Takes a place among the connection's unpaid rental bookings; throws DomainError at the limit. */
      reserveHold?: () => Promise<HoldPlace>;
    };

/** A place among a connection's unpaid bookings: kept by the booking made, or given back. */
export interface HoldPlace {
  keep(bookingId: string): void;
  release(): void;
}

/** A booking about to be saved that needs its deposit paid online. */
export interface DepositDraft {
  bookingId: string;
  reference: string;
  amount: number;
  serviceName: string;
  startsAt: Date;
}

/** Opens and closes hosted checkouts for guest deposits (ADR-0005 part 4). */
export interface GuestCheckout {
  provider: 'PAYMONGO';
  /** Opens the checkout before the booking is saved; throws DomainError when it cannot. */
  start(draft: DepositDraft): Promise<CreatedCheckout>;
  /** Closes a checkout whose booking was not saved. Best effort: never throws. */
  abandon(checkoutId: string): Promise<void>;
}

export interface DepositPlan extends DepositDraft {
  percent: number;
  checkout: CreatedCheckout;
  provider: 'PAYMONGO';
}

/** A new booking: the staff request, or a guest's mapped to it (source ONLINE, no override). */
export type NewBookingInput = Omit<z.output<typeof createBookingRequestSchema>, 'source'> & {
  source: BookingSource;
};

export const REQUEST_EMAIL_MESSAGE =
  'Add your email: the business replies to booking requests by email.';
export const REQUEST_OPEN_MESSAGE =
  'You already have a booking request waiting for this departure. Please wait for the business to answer it, or contact them.';
export const REQUEST_CUTOFF_MESSAGE = `Booking requests close ${REQUEST_CUTOFF_HOURS} hours before the departure. Please contact the business.`;

const HOUR_MS = 60 * 60 * 1000;

/**
 * When an on-request booking expires unanswered: REQUEST_REPLY_HOURS after it is made, and never
 * after the departure starts (ADR-0004 decision 3).
 */
export function requestReplyBy(now: Date, startsAt: Date): Date {
  return new Date(Math.min(now.getTime() + REQUEST_REPLY_HOURS * HOUR_MS, startsAt.getTime()));
}

/** When an approved request's deposit must be paid: REQUEST_PAY_HOURS, capped at the start. */
export function requestPayBy(now: Date, startsAt: Date): Date {
  return new Date(Math.min(now.getTime() + REQUEST_PAY_HOURS * HOUR_MS, startsAt.getTime()));
}
export const DEPOSIT_UNAVAILABLE_MESSAGE =
  'This booking needs a deposit paid online, which this business has not set up. Please contact them to book it.';
/**
 * Unpaid holds together take at most half of a departure's seats, rounded up, so a guest (or a
 * bot) repeating unpaid bookings cannot make a departure look full; the rest is for paid and
 * staff bookings (owner decision, 2026-12-07; ADR-0005).
 */
export function holdLimit(capacity: number): number {
  return Math.ceil(capacity / 2);
}

/** What a guest is told when the seats left for unpaid holds are fewer than the party. */
export function holdLimitMessage(left: number): string {
  return left > 0
    ? `Only ${left} ${left === 1 ? 'seat' : 'seats'} on this departure can be booked online right now. Please book fewer guests or contact the business.`
    : 'No seats on this departure can be booked online right now. Please try again later or contact the business.';
}

/** Seats held by unpaid bookings on a departure (PENDING: each has a hold, a database check). */
async function heldSeats(tx: Tx | PrismaClient, departureId: string): Promise<number> {
  const rows = await tx.$queryRaw<{ held: number }[]>`
    SELECT COALESCE(SUM("seatsHeld"), 0)::int AS held
    FROM booking WHERE "departureId" = ${departureId}::uuid AND status = 'PENDING'`;
  return rows[0]?.held ?? 0;
}

/** Refuses a hold that would take more than the departure's limit for unpaid holds. */
async function checkHoldLimit(
  tx: Tx | PrismaClient,
  departureId: string,
  capacity: number,
  people: number,
): Promise<void> {
  const left = holdLimit(capacity) - (await heldSeats(tx, departureId));
  if (people > left) throw new DomainError('CONFLICT', holdLimitMessage(Math.max(0, left)));
}

/**
 * After a hold on a departure ends unpaid, the same phone number or email cannot place another
 * hold on it for this long (owner decision, 2026-12-08; ADR-0005): one guest cannot keep the
 * online share blocked with one unpaid booking after another.
 */
export const HOLD_COOLDOWN_MS = 60 * 60 * 1000;

export const HOLD_COOLDOWN_MESSAGE =
  'A booking on this departure with these contact details ended unpaid less than an hour ago. Please try again later or contact the business.';

export const RENTAL_COOLDOWN_MESSAGE =
  'A booking for these dates with these contact details ended unpaid less than an hour ago. Please try again later or contact the business.';

/**
 * The digits that identify a phone number: the last 10, so "+63 917 123 4567" and
 * "0917 123 4567" match; all of them when there are fewer.
 */
export function phoneKey(phone: string): string {
  return phone.replace(/\D/g, '').slice(-10);
}

/**
 * Refuses a hold when a hold on the same departure (its id), or on the same rental for an
 * overlapping period (ADR-0021), with the same phone number or email ended
 * unpaid within HOLD_COOLDOWN_MS. "Ended unpaid" is the hold sweep's EXPIRED change; cancellations
 * by staff do not count.
 */
export async function checkHoldCooldown(
  db: Tx | PrismaClient,
  organizationId: string,
  /** A departure, or a period of a rental or of accommodation that shares its rooms. */
  target: string | { serviceIds: readonly string[]; startsAt: Date; endsAt: Date },
  guest: { phone: string; email?: string | null | undefined },
  now = new Date(),
): Promise<void> {
  const departureId = typeof target === 'string' ? target : null;
  const rental = typeof target === 'string' ? null : target;
  const since = new Date(now.getTime() - HOLD_COOLDOWN_MS);
  const phone = phoneKey(guest.phone);
  // The inbox, not the spelling: "a.n.a+1@gmail.com" is "ana@gmail.com" (security review,
  // 2026-12-08). The SQL below works out the same key for the stored address.
  const email = guest.email ? inboxKey(guest.email.trim()) : null;
  const rows = await db.$queryRaw<{ found: boolean }[]>`
    SELECT EXISTS (
      SELECT 1 FROM booking b
      JOIN booking_status_change c
        ON c."bookingId" = b.id AND c."organizationId" = b."organizationId"
      WHERE (b."departureId" = ${departureId}::uuid
          OR (b."rentalServiceId" = ANY(${[...(rental?.serviceIds ?? [])]}::uuid[])
            AND b."rentalStartsAt" < ${rental?.endsAt ?? null}::timestamptz
            AND b."rentalEndsAt" > ${rental?.startsAt ?? null}::timestamptz))
        AND b."organizationId" = ${organizationId}::uuid
        AND b.status = 'EXPIRED'
        AND c."toStatus" = 'EXPIRED' AND c."createdAt" > ${since}
        AND (
          (${phone} <> '' AND right(regexp_replace(b."guestPhone", '[^0-9]', '', 'g'), 10) = ${phone})
          OR (${email}::text IS NOT NULL AND (
            WITH e AS (SELECT
              split_part(split_part(lower(trim(b."guestEmail")), '@', 1), '+', 1) AS local,
              split_part(lower(trim(b."guestEmail")), '@', 2) AS domain)
            SELECT CASE WHEN domain IN ('gmail.com', 'googlemail.com')
              THEN replace(local, '.', '') || '@gmail.com' ELSE local || '@' || domain END
            FROM e
          ) = ${email}::text)
        )
    ) AS found`;
  if (rows[0]?.found) {
    throw new DomainError('CONFLICT', rental ? RENTAL_COOLDOWN_MESSAGE : HOLD_COOLDOWN_MESSAGE);
  }
}

/**
 * Refuses a request when the same phone number or inbox already has one waiting for an answer on
 * the departure. The few waiting requests are compared here, with the same keys as the cooldown.
 */
async function checkOpenRequest(
  tx: Tx,
  organizationId: string,
  departureId: string,
  guest: { phone: string; email?: string | null | undefined },
): Promise<void> {
  const waiting = await tx.booking.findMany({
    where: {
      organizationId,
      departureId,
      isRequest: true,
      status: 'PENDING',
      approvedAt: null,
      holdExpiresAt: { gt: new Date() },
    },
    select: { guestPhone: true, guestEmail: true },
  });
  const phone = phoneKey(guest.phone);
  const email = guest.email ? inboxKey(guest.email.trim()) : null;
  const same = waiting.some(
    (w) =>
      (phone !== '' && phoneKey(w.guestPhone) === phone) ||
      (email !== null && w.guestEmail !== null && inboxKey(w.guestEmail.trim()) === email),
  );
  if (same) throw new DomainError('CONFLICT', REQUEST_OPEN_MESSAGE);
}

export const PRICE_CHANGED_MESSAGE =
  'The price of this trip just changed. Please check it and book again.';
/**
 * Guests book a private trip online only on a tour that takes a deposit, paid within the usual
 * hold (owner decision, 2026-12-11; ADR-0014 decision 6): an unpaid private booking would take a
 * whole departure. On other tours, and on on-request tours, they contact the business.
 */
export const GUEST_PRIVATE_MESSAGE =
  'Private trips are booked with the business. Please contact them to book one.';
/** The same, for the whole vehicle of a transfer (ADR-0020). */
export const GUEST_WHOLE_VEHICLE_MESSAGE =
  'The whole vehicle is booked with the business. Please contact them to book it.';

export const PICKUP_REQUIRED_MESSAGE = 'Enter where to pick you up.';
export const PLACES_ONLY_TRANSFER_MESSAGE = 'Only a transfer takes pick-up and drop-off places.';
export const TRANSFER_TRIP_MESSAGE = 'Pick one of the trips scheduled for this transfer.';
export const RENTAL_NOT_DEPARTURE = 'A rental is booked for a period, not on a trip.';
export const STAY_NOT_DEPARTURE = 'Accommodation is booked by the night, not on a trip.';

/**
 * A transfer booking needs a pick-up place; a tour booking takes neither place (ADR-0020
 * decisions 4 and 6). Checked before a deposit's checkout opens, and again when it is saved.
 */
function checkPlaces(
  kind: ServiceKind,
  places: { pickupPlace?: string | null; dropoffPlace?: string | null },
): void {
  if (kind === 'TRANSFER') {
    if (!places.pickupPlace) throw new DomainError('BAD_REQUEST', PICKUP_REQUIRED_MESSAGE);
  } else if (places.pickupPlace != null || places.dropoffPlace != null) {
    throw new DomainError('BAD_REQUEST', PLACES_ONLY_TRANSFER_MESSAGE);
  }
}

const NOT_FOUND = 'Booking not found';
const lineList = bookingPriceSchema.shape.lines;

const SELECT = {
  id: true,
  reference: true,
  status: true,
  holdExpiresAt: true,
  adults: true,
  children: true,
  infants: true,
  isPrivate: true,
  seatsHeld: true,
  source: true,
  sourceNote: true,
  guestName: true,
  guestPhone: true,
  guestEmail: true,
  notes: true,
  pickupPlace: true,
  dropoffPlace: true,
  currency: true,
  priceLines: true,
  serviceName: true,
  listPriceAmount: true,
  priceAmount: true,
  includedFeesAmount: true,
  payOnDayAmount: true,
  totalAmount: true,
  overrideReason: true,
  depositAmount: true,
  isRequest: true,
  approvedAt: true,
  approvedBy: { select: { id: true, name: true } },
  createdAt: true,
  createdBy: { select: { id: true, name: true } },
  departure: {
    select: {
      id: true,
      serviceId: true,
      startsAt: true,
      periodName: true,
      service: { select: { name: true, kind: true, routeFrom: true, routeTo: true } },
    },
  },
  rentalStartsAt: true,
  rentalEndsAt: true,
  rentalUnitCount: true,
  rentalPeriodUnit: true,
  checkInMinute: true,
  checkOutMinute: true,
  refundDays: true,
  rentalService: { select: { id: true, name: true, rentalPlace: true, heldAtPickup: true } },
} as const;

const DETAIL_SELECT = {
  ...SELECT,
  statusChanges: {
    select: {
      fromStatus: true,
      toStatus: true,
      reason: true,
      createdAt: true,
      changedBy: { select: { id: true, name: true } },
    },
    orderBy: { createdAt: 'asc' },
  },
  payments: {
    select: {
      id: true,
      kind: true,
      status: true,
      provider: true,
      method: true,
      amount: true,
      currency: true,
      reference: true,
      note: true,
      receivedAt: true,
      recordedBy: { select: { id: true, name: true } },
      voidedAt: true,
      voidedBy: { select: { id: true, name: true } },
      voidReason: true,
      createdAt: true,
    },
    orderBy: { createdAt: 'asc' },
  },
} as const;

interface BookingRow {
  id: string;
  reference: string;
  status: BookingStatus;
  holdExpiresAt: Date | null;
  adults: number;
  children: number;
  infants: number;
  isPrivate: boolean;
  seatsHeld: number;
  source: Booking['source'];
  sourceNote: string;
  guestName: string;
  guestPhone: string;
  guestEmail: string | null;
  notes: string;
  pickupPlace: string | null;
  dropoffPlace: string | null;
  currency: string;
  priceLines: unknown;
  serviceName: string;
  listPriceAmount: number;
  priceAmount: number;
  includedFeesAmount: number;
  payOnDayAmount: number;
  totalAmount: number;
  overrideReason: string | null;
  depositAmount: number | null;
  isRequest: boolean;
  approvedAt: Date | null;
  approvedBy: { id: string; name: string } | null;
  createdAt: Date;
  createdBy: { id: string; name: string } | null;
  /** Null on a rental booking, which has the rental fields instead (ADR-0021). */
  departure: {
    id: string;
    serviceId: string;
    startsAt: Date;
    periodName: string | null;
    service: {
      name: string;
      kind: ServiceKind;
      routeFrom: string | null;
      routeTo: string | null;
    };
  } | null;
  rentalStartsAt: Date | null;
  rentalEndsAt: Date | null;
  rentalUnitCount: number | null;
  rentalPeriodUnit: 'HOUR' | 'DAY' | 'NIGHT' | null;
  /** Stays only (ADR-0022). */
  checkInMinute: number | null;
  checkOutMinute: number | null;
  refundDays: number | null;
  rentalService: {
    id: string;
    name: string;
    rentalPlace: string | null;
    heldAtPickup: string | null;
  } | null;
}

/** A booking's departure in the contract; null for a rental booking. */
function departureOf(row: BookingRow, timezone: string): Booking['departure'] {
  const departure = row.departure;
  if (!departure) return null;
  const local = toLocal(departure.startsAt, timezone);
  return {
    id: departure.id,
    serviceId: departure.serviceId,
    serviceName: departure.service.name,
    startsAt: departure.startsAt.toISOString(),
    localDate: local.date,
    localTime: local.time,
    periodName: departure.periodName,
    serviceKind: departure.service.kind,
    routeFrom: departure.service.routeFrom,
    routeTo: departure.service.routeTo,
  };
}

/** Whole days from one local date to another. */
function daysFrom(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** A rental booking's items and period in the contract (ADR-0021); null otherwise. */
function rentalOf(row: BookingRow, timezone: string): Booking['rental'] {
  const service = row.rentalService;
  if (
    !service ||
    row.rentalStartsAt === null ||
    row.rentalEndsAt === null ||
    row.rentalUnitCount === null ||
    row.rentalPeriodUnit === null ||
    // A stay has its own part of the contract (stayOf).
    row.rentalPeriodUnit === 'NIGHT'
  ) {
    return null;
  }
  const start = toLocal(row.rentalStartsAt, timezone);
  const end = toLocal(row.rentalEndsAt, timezone);
  return {
    serviceId: service.id,
    serviceName: service.name,
    startsAt: row.rentalStartsAt.toISOString(),
    endsAt: row.rentalEndsAt.toISOString(),
    localDate: start.date,
    localTime: start.time,
    returnDate: end.date,
    returnTime: end.time,
    unit: row.rentalPeriodUnit,
    length:
      row.rentalPeriodUnit === 'HOUR'
        ? Math.round((row.rentalEndsAt.getTime() - row.rentalStartsAt.getTime()) / 3_600_000)
        : daysFrom(start.date, end.date),
    count: row.rentalUnitCount,
    place: service.rentalPlace ?? '',
    heldAtPickup: service.heldAtPickup,
  };
}

/**
 * How many rooms a stay was sold as. An entire house's booking holds every room in it but is sold
 * as one house (ADR-0022 decision 14); each night's price line keeps the number sold, whatever
 * rooms the house has now.
 */
export function roomsSold(priceLines: unknown, unitCount: number): number {
  return lineList.parse(priceLines).find((l) => l.kind === 'NIGHT')?.quantity ?? unitCount;
}

/** A stay's rooms and nights in the contract (ADR-0022); null on any other booking. */
function stayOf(row: BookingRow, timezone: string): Booking['stay'] {
  if (row.rentalPeriodUnit !== 'NIGHT') return null;
  const service = row.rentalService;
  if (
    !service ||
    row.rentalStartsAt === null ||
    row.rentalEndsAt === null ||
    row.rentalUnitCount === null ||
    row.checkInMinute === null ||
    row.checkOutMinute === null
  ) {
    throw new Error('A stay without its nights (booking_item_check, booking_stay_check)');
  }
  const checkIn = toLocal(row.rentalStartsAt, timezone).date;
  const checkOut = toLocal(row.rentalEndsAt, timezone).date;
  return {
    serviceId: service.id,
    serviceName: service.name,
    checkIn,
    checkOut,
    nights: daysFrom(checkIn, checkOut),
    rooms: roomsSold(row.priceLines, row.rentalUnitCount),
    checkInMinute: row.checkInMinute,
    checkOutMinute: row.checkOutMinute,
    refundDays: row.refundDays,
    place: service.rentalPlace ?? '',
  };
}

interface PaymentRow {
  id: string;
  kind: Payment['kind'];
  status: Payment['status'];
  provider: Payment['provider'];
  method: Payment['method'];
  amount: number;
  currency: string;
  reference: string;
  note: string;
  /** Null only for a gateway attempt not paid yet. */
  receivedAt: Date | null;
  recordedBy: { id: string; name: string } | null;
  voidedAt: Date | null;
  voidedBy: { id: string; name: string } | null;
  voidReason: string | null;
  createdAt: Date;
}

/** Money that counts: succeeded, not voided. */
export interface PaymentSums {
  paid: number;
  refunded: number;
}

function sumOf(payments: readonly PaymentRow[]): PaymentSums {
  const sums = { paid: 0, refunded: 0 };
  for (const p of payments) {
    if (p.status !== 'SUCCEEDED' || p.voidedAt !== null) continue;
    if (p.kind === 'PAYMENT') sums.paid += p.amount;
    else sums.refunded += p.amount;
  }
  return sums;
}

/** Counted sums of one booking's payments, read in the caller's transaction. */
export async function paymentSums(
  tx: Tx,
  organizationId: string,
  bookingId: string,
): Promise<PaymentSums> {
  const groups = await tx.payment.groupBy({
    by: ['kind'],
    where: { organizationId, bookingId, status: 'SUCCEEDED', voidedAt: null },
    _sum: { amount: true },
  });
  const of = (kind: 'PAYMENT' | 'REFUND') => groups.find((g) => g.kind === kind)?._sum.amount ?? 0;
  return { paid: of('PAYMENT'), refunded: of('REFUND') };
}

interface DetailRow extends BookingRow {
  payments: PaymentRow[];
  statusChanges: {
    fromStatus: BookingStatus | null;
    toStatus: BookingStatus;
    reason: string | null;
    createdAt: Date;
    changedBy: { id: string; name: string } | null;
  }[];
}

function toBooking(row: BookingRow, timezone: string, sums: PaymentSums): Booking {
  return {
    id: row.id,
    reference: row.reference,
    status: row.status,
    holdExpiresAt: row.holdExpiresAt?.toISOString() ?? null,
    departure: departureOf(row, timezone),
    rental: rentalOf(row, timezone),
    stay: stayOf(row, timezone),
    adults: row.adults,
    children: row.children,
    infants: row.infants,
    isPrivate: row.isPrivate,
    seatsHeld: row.seatsHeld,
    source: row.source,
    sourceNote: row.sourceNote,
    guest: { name: row.guestName, phone: row.guestPhone, email: row.guestEmail },
    notes: row.notes,
    pickupPlace: row.pickupPlace,
    dropoffPlace: row.dropoffPlace,
    currency: row.currency,
    price: {
      serviceName: row.serviceName,
      // Written by this module from the same schema; parsed so a bad row fails loudly.
      lines: lineList.parse(row.priceLines),
      listPriceAmount: row.listPriceAmount,
      priceAmount: row.priceAmount,
      includedFeesAmount: row.includedFeesAmount,
      payOnDayAmount: row.payOnDayAmount,
      totalAmount: row.totalAmount,
      overrideReason: row.overrideReason,
    },
    depositAmount: row.depositAmount,
    payment: paymentSummary(row, sums.paid, sums.refunded),
    request: row.isRequest
      ? { approvedAt: row.approvedAt?.toISOString() ?? null, approvedBy: row.approvedBy }
      : null,
    createdAt: row.createdAt.toISOString(),
    createdBy: row.createdBy,
  };
}

function toDetail(row: DetailRow, timezone: string): BookingDetail {
  return {
    ...toBooking(row, timezone, sumOf(row.payments)),
    payments: row.payments.map((p) => ({
      id: p.id,
      kind: p.kind,
      status: p.status,
      provider: p.provider,
      method: p.method,
      amount: p.amount,
      currency: p.currency,
      reference: p.reference,
      note: p.note,
      receivedAt: p.receivedAt?.toISOString() ?? null,
      recordedBy: p.recordedBy,
      voided: p.voidedAt
        ? { at: p.voidedAt.toISOString(), by: p.voidedBy, reason: p.voidReason ?? '' }
        : null,
      createdAt: p.createdAt.toISOString(),
    })),
    history: row.statusChanges.map((change) => ({
      fromStatus: change.fromStatus,
      toStatus: change.toStatus,
      reason: change.reason,
      changedBy: change.changedBy,
      at: change.createdAt.toISOString(),
    })),
  };
}

export type Tx = Parameters<Parameters<PrismaClient['$transaction']>[0]>[0];

export async function loadDetail(
  db: PrismaClient | Tx,
  organization: BookingOrganization,
  bookingId: string,
): Promise<BookingDetail> {
  const row = await db.booking.findFirst({
    where: { id: bookingId, organizationId: organization.id },
    select: DETAIL_SELECT,
  });
  if (!row) throw new DomainError('NOT_FOUND', NOT_FOUND);
  return toDetail(row, organization.timezone);
}

// 32 characters without 0, 1, I and O, which are easy to misread; 32^8 references.
const REFERENCE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

export function newReference(): string {
  let reference = '';
  for (let i = 0; i < 8; i++) reference += REFERENCE_ALPHABET[randomInt(32)];
  return reference;
}

/** Whether `err` is a unique violation naming `field`. */
export function isUniqueViolation(err: unknown, field: string): boolean {
  if (typeof err !== 'object' || err === null || !('code' in err) || err.code !== 'P2002') {
    return false;
  }
  return JSON.stringify((err as { meta?: unknown }).meta ?? {}).includes(field);
}

/** Why a guarded seat update changed nothing, from the departure as it is now. */
async function seatRefusal(
  tx: Tx | PrismaClient,
  departureId: string,
  isPrivate: boolean,
  people: number,
  /** For a request: the latest moment it may still be made before the departure. */
  requestCutoff: Date | null = null,
): Promise<DomainError> {
  const departure = await tx.departure.findUnique({
    where: { id: departureId },
    select: {
      status: true,
      startsAt: true,
      isPrivate: true,
      capacity: true,
      seatsTaken: true,
      service: { select: { kind: true } },
    },
  });
  // Deleted meanwhile (possible only while it had no bookings).
  if (!departure) return new DomainError('NOT_FOUND', 'Departure not found');
  if (departure.status === 'CANCELLED') {
    return new DomainError('CONFLICT', 'This departure is cancelled.');
  }
  if (departure.startsAt <= new Date()) {
    return new DomainError('CONFLICT', 'This departure has started. Bookings close at the start.');
  }
  if (requestCutoff !== null && departure.startsAt <= requestCutoff) {
    return new DomainError('CONFLICT', REQUEST_CUTOFF_MESSAGE);
  }
  const { kind } = departure.service;
  if (departure.isPrivate) {
    return new DomainError(
      'CONFLICT',
      kind === 'TRANSFER'
        ? 'The whole vehicle is booked on this trip.'
        : 'A private booking holds this departure.',
    );
  }
  return capacityRefusal(kind, departure.capacity, departure.seatsTaken, isPrivate, people);
}

/** Why a party does not fit a departure's seats. */
function capacityRefusal(
  kind: ServiceKind,
  capacity: number,
  seatsTaken: number,
  isPrivate: boolean,
  people: number,
): DomainError {
  if (isPrivate) {
    if (seatsTaken > 0) {
      return new DomainError(
        'CONFLICT',
        `This departure already has bookings. ${
          kind === 'TRANSFER' ? 'The whole vehicle' : 'A private trip'
        } needs every seat free.`,
      );
    }
    return new DomainError(
      'CONFLICT',
      `This departure has ${capacity} seats, fewer than the group of ${people}.`,
    );
  }
  const left = capacity - seatsTaken;
  return new DomainError(
    'CONFLICT',
    left === 0
      ? 'This departure is full.'
      : `Only ${left} ${left === 1 ? 'seat is' : 'seats are'} left.`,
  );
}

/** Whether a booking already made is for the departure or start this request names. */
function sameTarget(
  made: { departureId: string; departure: { serviceId: string; startsAt: Date } },
  input: Pick<NewBookingInput, 'departureId' | 'start'>,
): boolean {
  if (input.departureId !== undefined) return made.departureId === input.departureId;
  return (
    input.start !== undefined &&
    made.departure.serviceId === input.start.serviceId &&
    made.departure.startsAt.getTime() === Date.parse(input.start.startsAt)
  );
}

/**
 * Creates a staff booking (ADR-0004): CONFIRMED when saved, priced from the service as it is
 * now, and kept at that price. Seats are taken by one guarded update of the departure in the
 * same transaction, so concurrent bookings can never oversell it.
 *
 * A request repeating an idempotency key gets the booking that key already made
 * (`replayed: true`), even when both arrive at once: the unique key makes the later one roll
 * back, seats included. A repeated key with a different request is refused (409).
 */
export async function createBooking(
  db: PrismaClient,
  organization: BookingOrganization,
  channel: BookingChannel,
  input: NewBookingInput,
): Promise<{ booking: BookingDetail; replayed: boolean }> {
  if (channel.kind === 'GUEST' && (input.source !== 'ONLINE' || input.priceOverride)) {
    throw new DomainError('BAD_REQUEST', 'Guests book online, at the listed price.');
  }
  if (channel.kind === 'STAFF' && input.source === 'ONLINE') {
    throw new DomainError('BAD_REQUEST', 'Only the public booking page makes online bookings.');
  }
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
        departureId: true,
        departure: { select: { serviceId: true, startsAt: true } },
        adults: true,
        children: true,
        infants: true,
        isPrivate: true,
        source: true,
        sourceNote: true,
        guestName: true,
        guestPhone: true,
        guestEmail: true,
        notes: true,
        pickupPlace: true,
        dropoffPlace: true,
        priceAmount: true,
        overrideReason: true,
      },
    });
    if (!existing) return null;
    // A reused key with a different booking is a client bug: say so rather than return a booking
    // that is not the one asked for. A rental booking's key is never a tour's (ADR-0021).
    const override = input.priceOverride;
    if (
      existing.departureId === null ||
      !sameTarget(onDeparture(existing), input) ||
      existing.adults !== input.adults ||
      existing.children !== input.children ||
      existing.infants !== input.infants ||
      existing.isPrivate !== input.isPrivate ||
      existing.source !== input.source ||
      existing.sourceNote !== input.sourceNote ||
      existing.guestName !== input.guest.name ||
      existing.guestPhone !== input.guest.phone ||
      existing.guestEmail !== (input.guest.email ?? null) ||
      existing.notes !== input.notes ||
      existing.pickupPlace !== (input.pickupPlace ?? null) ||
      existing.dropoffPlace !== (input.dropoffPlace ?? null) ||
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
  // booking is saved with it in one transaction (ADR-0005 part 4).
  const draft = channel.kind === 'GUEST' ? await draftDeposit(db, organization, input) : null;
  if (draft) {
    if (channel.kind !== 'GUEST' || !channel.checkout) {
      throw new DomainError('CONFLICT', DEPOSIT_UNAVAILABLE_MESSAGE);
    }
    const checkout = await channel.checkout.start(draft.draft);
    const plan: DepositPlan = {
      ...draft.draft,
      percent: draft.percent,
      checkout,
      provider: channel.checkout.provider,
    };
    try {
      const booking = await db.$transaction((tx) =>
        insertBooking(tx, organization, channel, input, plan),
      );
      return { booking, replayed: false };
    } catch (err) {
      // The commit may have succeeded with only its answer lost: then the checkout belongs to a
      // saved booking and must stay open.
      const saved = await db.payment.count({
        where: { provider: plan.provider, providerReference: checkout.id },
      });
      if (saved === 0) await channel.checkout.abandon(checkout.id);
      const made = await replay();
      if (made) return made;
      throw err;
    }
  }

  for (let attempt = 1; ; attempt++) {
    try {
      const booking = await db.$transaction((tx) =>
        insertBooking(tx, organization, channel, input),
      );
      return { booking, replayed: false };
    } catch (err) {
      // The same key may have booked meanwhile: its unique index rolled this attempt back, or its
      // seats made the departure look full. Either way the answer is the booking it made (or a
      // conflict, if that booking differs from this request).
      const made = await replay();
      if (made) return made;
      // A new reference matched an existing one (about 1 in 10^12): try another.
      if (attempt < 3 && isUniqueViolation(err, 'reference')) continue;
      throw err;
    }
  }
}

const DEPOSIT_SERVICE_SELECT = {
  name: true,
  kind: true,
  status: true,
  confirmationMode: true,
  depositPercent: true,
  tourType: true,
  durationDays: true,
  joinerEnabled: true,
  adultPrice: true,
  childPrice: true,
  infantPrice: true,
  privatePrice: true,
  privateTiers: true,
  operatingWeekdays: true,
  departurePeriods: true,
  defaultCapacity: true,
  fees: {
    select: { name: true, amount: true, collection: true },
    orderBy: { position: 'asc' },
  },
} as const;

/**
 * The departure a guest's deposit booking is for, read outside any transaction: the departure
 * named, or the one at the tour's start, or for a start without one yet the departure it will
 * create (`virtual`: the tour's default seats, none taken). Null when the booking will be refused
 * anyway: the insert then gives the reason. A date the tour does not run is refused here.
 */
async function depositTarget(
  db: PrismaClient,
  organization: BookingOrganization,
  input: NewBookingInput,
) {
  const departureSelect = {
    id: true,
    serviceId: true,
    startsAt: true,
    status: true,
    isPrivate: true,
    capacity: true,
    seatsTaken: true,
    service: { select: DEPOSIT_SERVICE_SELECT },
  } as const;
  let target;
  if (input.departureId !== undefined) {
    const departure = await db.departure.findFirst({
      where: { id: input.departureId, organizationId: organization.id },
      select: departureSelect,
    });
    target = departure && { ...departure, virtual: false };
  } else if (input.start !== undefined) {
    const service = await db.service.findFirst({
      where: { id: input.start.serviceId, organizationId: organization.id },
      select: { ...DEPOSIT_SERVICE_SELECT, id: true },
    });
    // Only a tour has open starts: the insert refuses a transfer or a rental.
    if (!service || service.kind !== 'TOUR') return null;
    const startsAt = new Date(Date.parse(input.start.startsAt));
    try {
      periodAt(service, startsAt, organization.timezone);
    } catch (err) {
      if (err instanceof DomainError) return null;
      throw err;
    }
    const departures = await db.departure.findMany({
      where: { organizationId: organization.id, serviceId: service.id, startsAt },
      select: departureSelect,
    });
    const scheduled = departures.find((d) => d.status === 'SCHEDULED');
    if (scheduled) target = { ...scheduled, virtual: false };
    else if (departures.length > 0) return null;
    else {
      target = {
        // A key for the hold and package checks only; the insert creates the departure.
        id: randomUUID(),
        serviceId: service.id,
        startsAt,
        status: 'SCHEDULED' as const,
        isPrivate: false,
        capacity: service.defaultCapacity,
        seatsTaken: 0,
        service,
        virtual: true,
      };
    }
  }
  // Guests only: an unpublished service's trips do not exist for them, so the insert answers
  // not found before anything about its places (security review).
  if (!target || target.service.status !== 'PUBLISHED') return null;
  checkPlaces(target.service.kind, input);
  await checkDateOpen(
    db,
    organization.id,
    {
      id: target.serviceId,
      kind: target.service.kind,
      operatingWeekdays: target.service.operatingWeekdays,
    },
    target.startsAt,
    organization.timezone,
  );
  return target;
}

/**
 * For a guest booking whose service takes a deposit: the amount and a new booking's id and
 * reference, read outside any transaction (the insert checks them again under its lock). Null
 * when no deposit applies, or when the booking would be refused anyway: the insert then gives
 * the reason. A departure without enough seats is refused here, before opening a checkout.
 */
async function draftDeposit(
  db: PrismaClient,
  organization: BookingOrganization,
  input: NewBookingInput,
): Promise<{ draft: DepositDraft; percent: number } | null> {
  const departure = await depositTarget(db, organization, input);
  const service = departure?.service;
  if (
    !departure ||
    !service ||
    service.status !== 'PUBLISHED' ||
    service.confirmationMode !== 'INSTANT' ||
    service.depositPercent === null
  ) {
    return null;
  }
  const party = {
    adults: input.adults,
    children: input.children,
    infants: input.infants,
    isPrivate: input.isPrivate,
  };
  const priced = priceBooking(
    { ...withDepartureKind(service), privateTiers: privateTiersSchema.parse(service.privateTiers) },
    party,
  );
  if (!priced.ok) return null;
  const amount = depositFor(priced.price.priceAmount, service.depositPercent);
  if (amount === null) return null;
  const people = party.adults + party.children + party.infants;
  if (
    departure.status !== 'SCHEDULED' ||
    departure.startsAt <= new Date() ||
    departure.isPrivate ||
    (input.isPrivate
      ? departure.seatsTaken > 0 || people > departure.capacity
      : departure.seatsTaken + people > departure.capacity)
  ) {
    throw departure.virtual
      ? capacityRefusal(service.kind, departure.capacity, 0, input.isPrivate, people)
      : await seatRefusal(db, departure.id, input.isPrivate, people);
  }
  // Before opening a checkout, so a refused guest leaves none behind; checked again under the
  // departure's lock when the booking is saved. A private hold takes the whole departure and
  // is not counted in the unpaid-hold share (ADR-0014 decision 6); the cooldown still applies.
  const days = packageDays(service);
  if (days !== null && !input.isPrivate) {
    const own = { id: departure.id, serviceId: departure.serviceId, startsAt: departure.startsAt };
    if (await heldByPackage(db, organization.id, own, days)) {
      throw new DomainError('CONFLICT', PACKAGE_HELD_MESSAGE);
    }
  }
  if (!input.isPrivate) await checkHoldLimit(db, departure.id, departure.capacity, people);
  await checkHoldCooldown(db, organization.id, departure.id, input.guest);
  return {
    percent: service.depositPercent,
    draft: {
      bookingId: randomUUID(),
      reference: newReference(),
      amount,
      serviceName: service.name,
      startsAt: departure.startsAt,
    },
  };
}

async function insertBooking(
  tx: Tx,
  organization: BookingOrganization,
  channel: BookingChannel,
  input: NewBookingInput,
  deposit: DepositPlan | null = null,
): Promise<BookingDetail> {
  const actorId = channel.kind === 'STAFF' ? channel.actorId : null;
  // A departure there is, or a tour's start on an open date whose departure is created below,
  // under the service lock (ADR-0015 decision 4).
  let found: { id: string; serviceId: string; startsAt: Date } | null = null;
  let serviceId: string;
  if (input.departureId !== undefined) {
    found = await tx.departure.findFirst({
      where: { id: input.departureId, organizationId: organization.id },
      select: { id: true, serviceId: true, startsAt: true },
    });
    if (!found) throw new DomainError('NOT_FOUND', 'Departure not found');
    serviceId = found.serviceId;
  } else if (input.start !== undefined) {
    serviceId = input.start.serviceId;
  } else {
    throw new DomainError('BAD_REQUEST', PICK_DEPARTURE_MESSAGE);
  }
  const now = new Date();

  // Share-lock the service: archiving, price edits and fee changes wait for this booking, so it
  // is priced from one consistent version of the service. A private booking locks it exclusively:
  // shared bookings and new departures of the tour (which share-lock it too) wait, so none slips
  // into a private package's days while it is being booked (ADR-0014 decision 5). Always the
  // first lock a booking takes, so the two orders cannot deadlock.
  const locked = input.isPrivate
    ? await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM service
        WHERE id = ${serviceId}::uuid AND "organizationId" = ${organization.id}::uuid
        FOR UPDATE`
    : await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM service
        WHERE id = ${serviceId}::uuid AND "organizationId" = ${organization.id}::uuid
        FOR SHARE`;
  if (locked.length === 0) throw new DomainError('NOT_FOUND', 'Departure not found');
  const service = await tx.service.findUniqueOrThrow({
    where: { id: serviceId },
    select: {
      kind: true,
      departurePeriods: true,
      operatingWeekdays: true,
      defaultCapacity: true,
      name: true,
      status: true,
      confirmationMode: true,
      depositPercent: true,
      tourType: true,
      durationDays: true,
      joinerEnabled: true,
      adultPrice: true,
      childPrice: true,
      infantPrice: true,
      privatePrice: true,
      privateTiers: true,
      fees: {
        select: { name: true, amount: true, collection: true },
        orderBy: { position: 'asc' },
      },
    },
  });
  if (channel.kind === 'GUEST') {
    // Checked under the share lock, so a service unpublished meanwhile is refused. A draft or
    // archived service is not on the public page: its departures do not exist for guests.
    if (service.status !== 'PUBLISHED') throw new DomainError('NOT_FOUND', 'Departure not found');
  } else if (service.status === 'ARCHIVED') {
    throw new DomainError('CONFLICT', 'This service is archived. Publish it again to book it.');
  }
  // A rental is booked for a period, never on a departure (ADR-0021).
  if (service.kind === 'RENTAL') throw new DomainError('BAD_REQUEST', RENTAL_NOT_DEPARTURE);
  if (service.kind === 'ACCOMMODATION') throw new DomainError('BAD_REQUEST', STAY_NOT_DEPARTURE);
  checkPlaces(service.kind, input);
  // A transfer is booked only on a trip staff scheduled (ADR-0020 decision 3).
  if (service.kind === 'TRANSFER' && !found) {
    throw new DomainError('BAD_REQUEST', TRANSFER_TRIP_MESSAGE);
  }
  // Only on a date the tour runs and is not closed (ADR-0015), checked under the service lock.
  // A start must be one of the tour's start times; its departure is created when there is none.
  let departure: { id: string; serviceId: string; startsAt: Date };
  if (found) {
    await checkDateOpen(
      tx,
      organization.id,
      { id: serviceId, kind: service.kind, operatingWeekdays: service.operatingWeekdays },
      found.startsAt,
      organization.timezone,
    );
    departure = found;
  } else {
    const startsAt = new Date(Date.parse(input.start?.startsAt ?? ''));
    const periodName = periodAt(service, startsAt, organization.timezone, now);
    await checkDateOpen(
      tx,
      organization.id,
      { id: serviceId, kind: service.kind, operatingWeekdays: service.operatingWeekdays },
      startsAt,
      organization.timezone,
    );
    departure = await departureAtStart(
      tx,
      organization.id,
      { id: serviceId, defaultCapacity: service.defaultCapacity },
      { startsAt, periodName },
    );
  }

  const party = {
    adults: input.adults,
    children: input.children,
    infants: input.infants,
    isPrivate: input.isPrivate,
  };
  if (
    channel.kind === 'GUEST' &&
    party.isPrivate &&
    (service.confirmationMode === 'ON_REQUEST' || service.depositPercent === null)
  ) {
    throw new DomainError(
      'CONFLICT',
      service.kind === 'TRANSFER' ? GUEST_WHOLE_VEHICLE_MESSAGE : GUEST_PRIVATE_MESSAGE,
    );
  }
  const priced = priceBooking(
    { ...withDepartureKind(service), privateTiers: privateTiersSchema.parse(service.privateTiers) },
    party,
    input.priceOverride,
  );
  if (!priced.ok) throw new DomainError('BAD_REQUEST', priced.message);
  const { price } = priced;
  // Guests pay the deposit online; staff bookings take none (ADR-0005). Checked under the share
  // lock: a deposit set or a price changed since the checkout opened refuses the booking.
  const depositAmount =
    channel.kind === 'GUEST' ? depositFor(price.priceAmount, service.depositPercent) : null;
  // A private trip online is always paid within the hold (ADR-0014 decision 6): one with nothing
  // to pay, such as a price of 0, is booked with the business.
  if (channel.kind === 'GUEST' && party.isPrivate && depositAmount === null) {
    throw new DomainError(
      'CONFLICT',
      service.kind === 'TRANSFER' ? GUEST_WHOLE_VEHICLE_MESSAGE : GUEST_PRIVATE_MESSAGE,
    );
  }
  // A guest's booking of an on-request service is a request: it holds its seats, unpaid, until
  // the business approves or declines it (ADR-0004 decision 3). A deposit is asked for only once
  // approved, so it needs the organization's online checkout as an instant booking would.
  const isRequest = channel.kind === 'GUEST' && service.confirmationMode === 'ON_REQUEST';
  if (isRequest) {
    if (depositAmount !== null && !(channel.kind === 'GUEST' && channel.checkout)) {
      throw new DomainError('CONFLICT', DEPOSIT_UNAVAILABLE_MESSAGE);
    }
    // The business answers by email (owner decision, 2026-12-08).
    if (!input.guest.email) throw new DomainError('BAD_REQUEST', REQUEST_EMAIL_MESSAGE);
    await checkHoldCooldown(tx, organization.id, departure.id, input.guest, now);
  } else {
    if (depositAmount !== null && deposit === null) {
      throw new DomainError('CONFLICT', DEPOSIT_UNAVAILABLE_MESSAGE);
    }
    if (deposit !== null && depositAmount !== deposit.amount) {
      throw new DomainError('CONFLICT', PRICE_CHANGED_MESSAGE);
    }
  }
  const status = deposit || isRequest ? 'PENDING' : 'CONFIRMED';
  const people = party.adults + party.children + party.infants;
  // Requests close REQUEST_CUTOFF_HOURS before the departure; other bookings at its start.
  const notAfter = isRequest ? new Date(now.getTime() + REQUEST_CUTOFF_HOURS * HOUR_MS) : now;

  // A private package also needs the other departures of its tour during its days free, and
  // closes them (ADR-0014 decision 5): they are locked first, in id order.
  const days = packageDays(service);
  if (days !== null && input.isPrivate) {
    await lockPackageWindow(tx, organization.id, departure, days);
  }

  // The guarded seat update: scheduled, not started, in this organization, and room for the
  // party. A private booking needs an empty departure and takes every seat.
  const taken = input.isPrivate
    ? await tx.$queryRaw<{ capacity: number; startsAt: Date }[]>`
        UPDATE departure
        SET "seatsTaken" = capacity, "isPrivate" = true, "updatedAt" = now()
        WHERE id = ${departure.id}::uuid AND "organizationId" = ${organization.id}::uuid
          AND status = 'SCHEDULED' AND "startsAt" > now() AND "startsAt" > ${notAfter}
          AND NOT "isPrivate" AND "seatsTaken" = 0 AND capacity >= ${people}
        RETURNING capacity, "startsAt"`
    : await tx.$queryRaw<{ capacity: number; startsAt: Date }[]>`
        UPDATE departure
        SET "seatsTaken" = "seatsTaken" + ${people}, "updatedAt" = now()
        WHERE id = ${departure.id}::uuid AND "organizationId" = ${organization.id}::uuid
          AND status = 'SCHEDULED' AND "startsAt" > now() AND "startsAt" > ${notAfter}
          AND NOT "isPrivate" AND "seatsTaken" + ${people} <= capacity
        RETURNING capacity, "startsAt"`;
  const capacity = taken[0]?.capacity;
  const startsAt = taken[0]?.startsAt;
  if (capacity === undefined || startsAt === undefined) {
    throw await seatRefusal(tx, departure.id, input.isPrivate, people, isRequest ? notAfter : null);
  }
  // Under the departure's lock, taken just above (see heldByPackage).
  if (
    days !== null &&
    !input.isPrivate &&
    (await heldByPackage(tx, organization.id, departure, days))
  ) {
    throw new DomainError('CONFLICT', PACKAGE_HELD_MESSAGE);
  }
  const holdExpiresAt = isRequest
    ? requestReplyBy(now, startsAt)
    : deposit
      ? new Date(now.getTime() + BOOKING_HOLD_MINUTES * 60 * 1000)
      : null;
  // A hold: the update above locks the departure, so holds booked at the same moment are counted
  // one after another and cannot pass the limit together.
  // A private hold takes the whole departure and is not counted (ADR-0014 decision 6).
  if (status === 'PENDING' && !party.isPrivate) {
    await checkHoldLimit(tx, departure.id, capacity, seatsFor(party, capacity));
  }
  // One waiting request per phone number or inbox on a departure (owner decision, 2026-12-08,
  // security review); also counted under the departure's lock.
  if (isRequest) await checkOpenRequest(tx, organization.id, departure.id, input.guest);

  const booking = await tx.booking.create({
    data: {
      ...(deposit ? { id: deposit.bookingId } : {}),
      organizationId: organization.id,
      departureId: departure.id,
      idempotencyKey: input.idempotencyKey,
      reference: deposit ? deposit.reference : newReference(),
      status,
      holdExpiresAt,
      depositAmount,
      isRequest,
      adults: party.adults,
      children: party.children,
      infants: party.infants,
      isPrivate: party.isPrivate,
      seatsHeld: seatsFor(party, capacity),
      source: input.source,
      sourceNote: input.sourceNote,
      guestName: input.guest.name,
      guestPhone: input.guest.phone,
      guestEmail: input.guest.email ?? null,
      notes: input.notes,
      pickupPlace: input.pickupPlace ?? null,
      dropoffPlace: input.dropoffPlace ?? null,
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
      // The organization comes from the booking (composite foreign key).
      statusChanges: {
        create: {
          fromStatus: null,
          toStatus: status,
          changedById: actorId,
        },
      },
    },
    select: { id: true },
  });
  if (deposit && holdExpiresAt) {
    await createDepositAttempt(tx, organization, booking.id, deposit, holdExpiresAt);
  }
  return loadDetail(tx, organization, booking.id);
}

/**
 * Saves a deposit's gateway attempt: pending until the verified webhook (ADR-0005 part 5), and
 * closed with the hold at `expiresAt`.
 */
export async function createDepositAttempt(
  tx: Tx,
  organization: Pick<BookingOrganization, 'id' | 'currency'>,
  bookingId: string,
  deposit: { provider: 'PAYMONGO'; checkout: CreatedCheckout; amount: number },
  expiresAt: Date,
): Promise<void> {
  await tx.payment.create({
    data: {
      organizationId: organization.id,
      bookingId,
      // Its own key: a later attempt for the same booking (a new pay link) gets another.
      idempotencyKey: randomUUID(),
      kind: 'PAYMENT',
      status: 'PENDING',
      provider: deposit.provider,
      providerReference: deposit.checkout.id,
      amount: deposit.amount,
      currency: organization.currency,
      checkoutUrl: deposit.checkout.url,
      expiresAt,
    },
  });
}

/**
 * Guests' requests waiting for the business (ADR-0004 decision 3), the one to answer soonest
 * first. A request whose reply time ended is left out: the hold sweep expires it.
 */
export async function listRequests(
  db: PrismaClient,
  organization: BookingOrganization,
): Promise<{ bookings: Booking[]; truncated: boolean }> {
  const rows = await db.booking.findMany({
    where: {
      organizationId: organization.id,
      isRequest: true,
      status: 'PENDING',
      approvedAt: null,
      holdExpiresAt: { gt: new Date() },
    },
    select: SELECT,
    orderBy: [{ holdExpiresAt: 'asc' }, { id: 'asc' }],
    take: BOOKINGS_LIST_MAX + 1,
  });
  // Nothing is paid before approval.
  const none = { paid: 0, refunded: 0 };
  return {
    bookings: rows
      .slice(0, BOOKINGS_LIST_MAX)
      .map((row) => toBooking(row, organization.timezone, none)),
    truncated: rows.length > BOOKINGS_LIST_MAX,
  };
}

/** A search for LIKE, with its wildcards escaped. */
function likePattern(search: string): string {
  return `%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/**
 * Bookings on the local dates `from` to `to`, earliest first: a tour or transfer booking whose
 * departure starts then, and a rental booking out at some point then (ADR-0021 task 8, owner
 * decision 2026-12-23), sorted together by when they start.
 */
export async function listBookings(
  db: PrismaClient,
  organization: BookingOrganization,
  query: z.output<typeof listBookingsQuerySchema>,
): Promise<{ bookings: Booking[]; truncated: boolean; total?: number }> {
  const range = localRange(query.from, query.to, organization.timezone);
  const pattern = query.q ? likePattern(query.q) : null;
  const reference = query.q ? likePattern(query.q.toUpperCase()) : null;
  const statuses = query.status ?? null;
  // A page and the count of every page, or the first BOOKINGS_LIST_MAX for the calendar.
  const page = query.page;
  const size = query.pageSize ?? BOOKINGS_PAGE_SIZE_DEFAULT;
  const take = page !== undefined ? size : BOOKINGS_LIST_MAX + 1;
  const skip = page !== undefined ? (page - 1) * size : 0;
  // Ordered ids first: Prisma cannot sort by the departure's start or the rental's pick-up.
  const orderedIds = (limit: number, offset: number) => db.$queryRaw<
    { id: string; total: bigint }[]
  >`
    SELECT b.id, count(*) OVER () AS total
    FROM booking b
    LEFT JOIN departure d ON d.id = b."departureId"
    JOIN service s ON s.id = COALESCE(d."serviceId", b."rentalServiceId")
    WHERE b."organizationId" = ${organization.id}::uuid
      AND (
        (d.id IS NOT NULL AND d."startsAt" >= ${range.gte} AND d."startsAt" < ${range.lt})
        OR (b."rentalStartsAt" < ${range.lt} AND b."rentalEndsAt" > ${range.gte})
      )
      AND (${query.serviceId ?? null}::uuid IS NULL OR s.id = ${query.serviceId ?? null}::uuid)
      AND (${query.kind ?? null}::text IS NULL OR s.kind::text = ${query.kind ?? null}::text)
      AND (${query.departureId ?? null}::uuid IS NULL
        OR b."departureId" = ${query.departureId ?? null}::uuid)
      AND (${statuses}::text[] IS NULL OR b.status::text = ANY(${statuses}::text[]))
      AND (${pattern}::text IS NULL
        OR b."guestName" ILIKE ${pattern}
        OR b."guestEmail" ILIKE ${pattern}
        OR b."guestPhone" LIKE ${pattern}
        OR b.reference LIKE ${reference})
    ORDER BY COALESCE(d."startsAt", b."rentalStartsAt"), b."createdAt", b.id
    LIMIT ${limit} OFFSET ${offset}`;
  const ordered = await orderedIds(take, skip);
  // A page past the last still says how many there are.
  const counted = ordered.length === 0 && skip > 0 ? await orderedIds(1, 0) : ordered;
  const total = page !== undefined ? Number(counted[0]?.total ?? 0) : undefined;
  const found = await db.booking.findMany({
    where: { organizationId: organization.id, id: { in: ordered.map((row) => row.id) } },
    select: SELECT,
  });
  const byId = new Map(found.map((row) => [row.id, row]));
  const rows = ordered.flatMap((row) => {
    const hit = byId.get(row.id);
    return hit ? [hit] : [];
  });
  const shown = page !== undefined ? rows : rows.slice(0, BOOKINGS_LIST_MAX);
  const groups = await db.payment.groupBy({
    by: ['bookingId', 'kind'],
    where: {
      organizationId: organization.id,
      bookingId: { in: shown.map((row) => row.id) },
      status: 'SUCCEEDED',
      voidedAt: null,
    },
    _sum: { amount: true },
  });
  const sums = new Map<string, PaymentSums>();
  for (const g of groups) {
    const entry = sums.get(g.bookingId) ?? { paid: 0, refunded: 0 };
    if (g.kind === 'PAYMENT') entry.paid += g._sum.amount ?? 0;
    else entry.refunded += g._sum.amount ?? 0;
    sums.set(g.bookingId, entry);
  }
  return {
    bookings: shown.map((row) =>
      toBooking(row, organization.timezone, sums.get(row.id) ?? { paid: 0, refunded: 0 }),
    ),
    truncated: page === undefined && rows.length > BOOKINGS_LIST_MAX,
    ...(total !== undefined ? { total } : {}),
  };
}

export function getBooking(
  db: PrismaClient,
  organization: BookingOrganization,
  bookingId: string,
): Promise<BookingDetail> {
  return loadDetail(db, organization, bookingId);
}

export interface LockedBooking {
  status: BookingStatus;
  currency: string;
  /** A tour or transfer booking's departure; null for a rental booking. */
  departureId: string | null;
  /** A rental booking's rental (ADR-0021); null otherwise. */
  rentalServiceId: string | null;
  /** A stay in accommodation (ADR-0022), which also has a rentalServiceId. */
  isStay: boolean;
  seatsHeld: number;
  isPrivate: boolean;
  /** The departure's start, or a rental booking's pick-up. */
  startsAt: Date;
  /** A guest's request not answered yet (ADR-0004 decision 3). */
  awaitingAnswer: boolean;
}

/** Locks the booking row for the rest of the transaction; null when not in this organization. */
export async function lockBooking(
  tx: Tx,
  organization: Pick<BookingOrganization, 'id'>,
  bookingId: string,
): Promise<LockedBooking | null> {
  const [row] = await tx.$queryRaw<LockedBooking[]>`
    SELECT b.status::text AS status, b.currency, b."departureId", b."rentalServiceId",
      b."seatsHeld", b."isPrivate", COALESCE(d."startsAt", b."rentalStartsAt") AS "startsAt",
      (b."rentalPeriodUnit" IS NOT DISTINCT FROM 'NIGHT') AS "isStay",
      (b."isRequest" AND b."approvedAt" IS NULL) AS "awaitingAnswer"
    FROM booking b LEFT JOIN departure d ON d.id = b."departureId"
    WHERE b.id = ${bookingId}::uuid AND b."organizationId" = ${organization.id}::uuid
    FOR UPDATE OF b`;
  return row ?? null;
}

export const STATUS_LABEL: Record<BookingStatus, string> = {
  PENDING: 'pending',
  CONFIRMED: 'confirmed',
  CANCELLED: 'cancelled',
  COMPLETED: 'completed',
  NO_SHOW: 'no-show',
  EXPIRED: 'expired',
};

export function isOneOf<T extends string>(value: string, list: readonly T[]): value is T {
  return (list as readonly string[]).includes(value);
}

/**
 * Before a pending or confirmed booking is cancelled or ends: a rental booking locks its rental's
 * service row, as every path that writes its holds does (ADR-0021), since the database deletes
 * the holds when the status changes. Nothing for a tour or transfer booking.
 */
export async function lockRentalOf(
  tx: Tx,
  organizationId: string,
  booking: { rentalServiceId: string | null },
): Promise<void> {
  if (booking.rentalServiceId === null) return;
  await tx.$queryRaw`
    SELECT id FROM service
    WHERE id = ${booking.rentalServiceId}::uuid AND "organizationId" = ${organizationId}::uuid
    FOR NO KEY UPDATE`;
}

/**
 * Gives back exactly the seats a booking held; a private booking frees the whole departure. A
 * rental booking has no seats: its units were freed with its status (lockRentalOf).
 */
export async function releaseSeats(
  tx: Tx,
  organizationId: string,
  booking: { departureId: string | null; seatsHeld: number; isPrivate: boolean },
): Promise<void> {
  if (booking.departureId === null) return;
  const released = await tx.$executeRaw`
    UPDATE departure
    SET "seatsTaken" = "seatsTaken" - ${booking.seatsHeld},
        "isPrivate" = "isPrivate" AND NOT ${booking.isPrivate},
        "updatedAt" = now()
    WHERE id = ${booking.departureId}::uuid AND "organizationId" = ${organizationId}::uuid`;
  if (released !== 1) throw new Error('Departure of a booking was not found');
}

/**
 * Cancels a pending or confirmed booking and gives its seats back to the departure, in one
 * transaction. Cancelling a cancelled booking changes nothing.
 */
export async function cancelBooking(
  db: PrismaClient,
  organization: BookingOrganization,
  actorId: string,
  bookingId: string,
  reason: string,
): Promise<{ booking: BookingDetail; changed: boolean }> {
  return db.$transaction(async (tx) => {
    const locked = await lockBooking(tx, organization, bookingId);
    if (!locked) throw new DomainError('NOT_FOUND', NOT_FOUND);
    if (locked.status === 'CANCELLED') {
      return { booking: await loadDetail(tx, organization, bookingId), changed: false };
    }
    if (!isOneOf(locked.status, CANCELLABLE_STATUSES)) {
      throw new DomainError(
        'CONFLICT',
        `This booking is ${STATUS_LABEL[locked.status]} and cannot be cancelled.`,
      );
    }
    await lockRentalOf(tx, organization.id, locked);
    await tx.booking.update({
      where: { id: bookingId },
      data: {
        status: 'CANCELLED',
        holdExpiresAt: null,
        statusChanges: {
          create: {
            fromStatus: locked.status,
            toStatus: 'CANCELLED',
            reason,
            changedById: actorId,
          },
        },
      },
    });
    await releaseSeats(tx, organization.id, locked);
    // A deposit not paid yet will not be: its attempt closes with the booking. The gateway's
    // session is expired by the hold sweep (ADR-0005 part 6), and a payment arriving anyway is
    // handled as a late payment (part 5).
    await tx.payment.updateMany({
      where: {
        organizationId: organization.id,
        bookingId,
        status: 'PENDING',
        provider: { not: 'MANUAL' },
      },
      data: { status: 'CANCELLED' },
    });
    return { booking: await loadDetail(tx, organization, bookingId), changed: true };
  });
}

export const REQUEST_EMAIL_KEPT_MESSAGE =
  'This booking came as a request, and requests are answered by email. Keep an email address.';

/**
 * Changes a booking's guest details and notes (owner decision, 2026-12-09), for staff and online
 * bookings alike. Seats, price, source, payments and status stay as they are. Cancelled and
 * expired bookings are refused, and so is removing the email from a booking that came as a
 * request: requests are answered by email, and the database requires one (owner decision,
 * 2026-12-08, `booking_request_email`). Returns `changed: false` when nothing differed.
 */
export async function updateBooking(
  db: PrismaClient,
  organization: BookingOrganization,
  bookingId: string,
  input: z.output<typeof updateBookingRequestSchema>,
): Promise<{ booking: BookingDetail; changed: boolean }> {
  return db.$transaction(async (tx) => {
    const locked = await lockBooking(tx, organization, bookingId);
    if (!locked) throw new DomainError('NOT_FOUND', NOT_FOUND);
    if (!isOneOf(locked.status, EDITABLE_STATUSES)) {
      throw new DomainError(
        'CONFLICT',
        `This booking is ${STATUS_LABEL[locked.status]} and cannot be edited.`,
      );
    }
    const data = {
      guestName: input.guest.name,
      guestPhone: input.guest.phone,
      guestEmail: input.guest.email,
      sourceNote: input.sourceNote,
      notes: input.notes,
      // Omitted: unchanged.
      ...(input.pickupPlace !== undefined && { pickupPlace: input.pickupPlace }),
      ...(input.dropoffPlace !== undefined && { dropoffPlace: input.dropoffPlace }),
    };
    const current = await tx.booking.findUniqueOrThrow({
      where: { id: bookingId },
      select: {
        guestName: true,
        guestPhone: true,
        guestEmail: true,
        sourceNote: true,
        notes: true,
        pickupPlace: true,
        dropoffPlace: true,
        isRequest: true,
        departure: { select: { service: { select: { kind: true } } } },
      },
    });
    // The places as they will be after the edit: a transfer keeps a pick-up place, a tour and a
    // rental have none.
    checkPlaces(current.departure?.service.kind ?? 'RENTAL', {
      pickupPlace: input.pickupPlace === undefined ? current.pickupPlace : input.pickupPlace,
      dropoffPlace: input.dropoffPlace === undefined ? current.dropoffPlace : input.dropoffPlace,
    });
    if (current.isRequest && data.guestEmail === null) {
      throw new DomainError('CONFLICT', REQUEST_EMAIL_KEPT_MESSAGE);
    }
    const changed = (Object.keys(data) as (keyof typeof data)[]).some(
      (key) => current[key] !== data[key],
    );
    if (changed) {
      // The row is locked and known to be this organization's (lockBooking above).
      await tx.booking.update({ where: { id: bookingId }, data });
    }
    return { booking: await loadDetail(tx, organization, bookingId), changed };
  });
}

/**
 * Marks a booking COMPLETED or NO_SHOW once its departure has started; either can be corrected
 * to the other. The booking keeps its seats: the trip ran.
 */
export async function setBookingStatus(
  db: PrismaClient,
  organization: BookingOrganization,
  actorId: string,
  bookingId: string,
  status: 'COMPLETED' | 'NO_SHOW',
): Promise<{ booking: BookingDetail; changed: boolean }> {
  return db.$transaction(async (tx) => {
    const locked = await lockBooking(tx, organization, bookingId);
    if (!locked) throw new DomainError('NOT_FOUND', NOT_FOUND);
    if (locked.status === status) {
      return { booking: await loadDetail(tx, organization, bookingId), changed: false };
    }
    if (!isOneOf(locked.status, ATTENDANCE_STATUSES)) {
      throw new DomainError(
        'CONFLICT',
        `This booking is ${STATUS_LABEL[locked.status]}. Only confirmed bookings can be marked.`,
      );
    }
    if (locked.startsAt > new Date()) {
      throw new DomainError(
        'CONFLICT',
        locked.rentalServiceId === null
          ? 'This departure has not started yet.'
          : locked.isStay
            ? 'This stay has not started yet.'
            : 'This rental has not been picked up yet.',
      );
    }
    await tx.booking.update({
      where: { id: bookingId },
      data: {
        status,
        statusChanges: {
          create: {
            fromStatus: locked.status,
            toStatus: status,
            changedById: actorId,
          },
        },
      },
    });
    return { booking: await loadDetail(tx, organization, bookingId), changed: true };
  });
}
