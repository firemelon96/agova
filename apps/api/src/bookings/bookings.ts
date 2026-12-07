import { randomInt } from 'node:crypto';
import {
  ATTENDANCE_STATUSES,
  CANCELLABLE_STATUSES,
  paymentSummary,
  priceBooking,
  seatsFor,
} from '@agova/booking';
import type { PrismaClient } from '@agova/db';
import {
  BOOKINGS_LIST_MAX,
  bookingPriceSchema,
  type Booking,
  type BookingDetail,
  type BookingSource,
  type BookingStatus,
  type Payment,
  type createBookingRequestSchema,
  type listBookingsQuerySchema,
} from '@agova/validation';
import type { z } from 'zod';
import { localRange, toLocal } from '../departures/local-time';
import { DomainError } from '../http';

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
export type BookingChannel = { kind: 'STAFF'; actorId: string } | { kind: 'GUEST' };

/** A new booking: the staff request, or a guest's mapped to it (source ONLINE, no override). */
export type NewBookingInput = Omit<z.output<typeof createBookingRequestSchema>, 'source'> & {
  source: BookingSource;
};

export const ON_REQUEST_MESSAGE =
  'This trip is booked on request. Please contact the business to book it.';
export const DEPOSIT_UNAVAILABLE_MESSAGE =
  'This trip needs a deposit, and online payment is not open yet. Please contact the business to book it.';
export const GUEST_PRIVATE_MESSAGE =
  'Private trips are booked with the business. Please contact them to book one.';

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
  currency: true,
  priceLines: true,
  serviceName: true,
  listPriceAmount: true,
  priceAmount: true,
  includedFeesAmount: true,
  payOnDayAmount: true,
  totalAmount: true,
  overrideReason: true,
  createdAt: true,
  createdBy: { select: { id: true, name: true } },
  departure: {
    select: { id: true, serviceId: true, startsAt: true, service: { select: { name: true } } },
  },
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
  currency: string;
  priceLines: unknown;
  serviceName: string;
  listPriceAmount: number;
  priceAmount: number;
  includedFeesAmount: number;
  payOnDayAmount: number;
  totalAmount: number;
  overrideReason: string | null;
  createdAt: Date;
  createdBy: { id: string; name: string } | null;
  departure: { id: string; serviceId: string; startsAt: Date; service: { name: string } };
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
  const local = toLocal(row.departure.startsAt, timezone);
  return {
    id: row.id,
    reference: row.reference,
    status: row.status,
    holdExpiresAt: row.holdExpiresAt?.toISOString() ?? null,
    departure: {
      id: row.departure.id,
      serviceId: row.departure.serviceId,
      serviceName: row.departure.service.name,
      startsAt: row.departure.startsAt.toISOString(),
      localDate: local.date,
      localTime: local.time,
    },
    adults: row.adults,
    children: row.children,
    infants: row.infants,
    isPrivate: row.isPrivate,
    seatsHeld: row.seatsHeld,
    source: row.source,
    sourceNote: row.sourceNote,
    guest: { name: row.guestName, phone: row.guestPhone, email: row.guestEmail },
    notes: row.notes,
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
    payment: paymentSummary(row, sums.paid, sums.refunded),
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

function newReference(): string {
  let reference = '';
  for (let i = 0; i < 8; i++) reference += REFERENCE_ALPHABET[randomInt(32)];
  return reference;
}

/** Whether `err` is a unique violation naming `field`. */
function isUniqueViolation(err: unknown, field: string): boolean {
  if (typeof err !== 'object' || err === null || !('code' in err) || err.code !== 'P2002') {
    return false;
  }
  return JSON.stringify((err as { meta?: unknown }).meta ?? {}).includes(field);
}

/** Why a guarded seat update changed nothing, from the departure as it is now. */
async function seatRefusal(
  tx: Tx,
  departureId: string,
  isPrivate: boolean,
  people: number,
): Promise<DomainError> {
  const departure = await tx.departure.findUnique({
    where: { id: departureId },
    select: { status: true, startsAt: true, isPrivate: true, capacity: true, seatsTaken: true },
  });
  // Deleted meanwhile (possible only while it had no bookings).
  if (!departure) return new DomainError('NOT_FOUND', 'Departure not found');
  if (departure.status === 'CANCELLED') {
    return new DomainError('CONFLICT', 'This departure is cancelled.');
  }
  if (departure.startsAt <= new Date()) {
    return new DomainError('CONFLICT', 'This departure has started. Bookings close at the start.');
  }
  if (departure.isPrivate) {
    return new DomainError('CONFLICT', 'A private booking holds this departure.');
  }
  if (isPrivate) {
    if (departure.seatsTaken > 0) {
      return new DomainError(
        'CONFLICT',
        'This departure already has bookings. A private trip needs every seat free.',
      );
    }
    return new DomainError(
      'CONFLICT',
      `This departure has ${departure.capacity} seats, fewer than the group of ${people}.`,
    );
  }
  const left = departure.capacity - departure.seatsTaken;
  return new DomainError(
    'CONFLICT',
    left === 0
      ? 'This departure is full.'
      : `Only ${left} ${left === 1 ? 'seat is' : 'seats are'} left.`,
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
  // One unpaid request would take every seat of a departure: private trips wait for deposits and
  // holds in slice 3 (owner decision, 2026-12-07).
  if (channel.kind === 'GUEST' && input.isPrivate) {
    throw new DomainError('CONFLICT', GUEST_PRIVATE_MESSAGE);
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
        priceAmount: true,
        overrideReason: true,
      },
    });
    if (!existing) return null;
    // A reused key with a different booking is a client bug: say so rather than return a booking
    // that is not the one asked for.
    const override = input.priceOverride;
    if (
      existing.departureId !== input.departureId ||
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

async function insertBooking(
  tx: Tx,
  organization: BookingOrganization,
  channel: BookingChannel,
  input: NewBookingInput,
): Promise<BookingDetail> {
  const actorId = channel.kind === 'STAFF' ? channel.actorId : null;
  const departure = await tx.departure.findFirst({
    where: { id: input.departureId, organizationId: organization.id },
    select: { id: true, serviceId: true },
  });
  if (!departure) throw new DomainError('NOT_FOUND', 'Departure not found');

  // Share-lock the service: archiving, price edits and fee changes wait for this booking, so it
  // is priced from one consistent version of the service.
  await tx.$queryRaw`SELECT id FROM service WHERE id = ${departure.serviceId}::uuid FOR SHARE`;
  const service = await tx.service.findUniqueOrThrow({
    where: { id: departure.serviceId },
    select: {
      name: true,
      status: true,
      confirmationMode: true,
      depositPercent: true,
      adultPrice: true,
      childPrice: true,
      infantPrice: true,
      privatePrice: true,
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
    // On-request bookings wait for the business's approval: slice 3 (owner decision, 2026-12-07).
    if (service.confirmationMode !== 'INSTANT') {
      throw new DomainError('CONFLICT', ON_REQUEST_MESSAGE);
    }
    // A deposit is paid through checkout, which opens in ADR-0005 part 4 (rule 9).
    if (service.depositPercent !== null) {
      throw new DomainError('CONFLICT', DEPOSIT_UNAVAILABLE_MESSAGE);
    }
  } else if (service.status === 'ARCHIVED') {
    throw new DomainError('CONFLICT', 'This service is archived. Publish it again to book it.');
  }

  const party = {
    adults: input.adults,
    children: input.children,
    infants: input.infants,
    isPrivate: input.isPrivate,
  };
  const priced = priceBooking(service, party, input.priceOverride);
  if (!priced.ok) throw new DomainError('BAD_REQUEST', priced.message);
  const { price } = priced;
  const people = party.adults + party.children + party.infants;

  // The guarded seat update: scheduled, not started, in this organization, and room for the
  // party. A private booking needs an empty departure and takes every seat.
  const taken = input.isPrivate
    ? await tx.$queryRaw<{ capacity: number }[]>`
        UPDATE departure
        SET "seatsTaken" = capacity, "isPrivate" = true, "updatedAt" = now()
        WHERE id = ${departure.id}::uuid AND "organizationId" = ${organization.id}::uuid
          AND status = 'SCHEDULED' AND "startsAt" > now() AND NOT "isPrivate"
          AND "seatsTaken" = 0 AND capacity >= ${people}
        RETURNING capacity`
    : await tx.$queryRaw<{ capacity: number }[]>`
        UPDATE departure
        SET "seatsTaken" = "seatsTaken" + ${people}, "updatedAt" = now()
        WHERE id = ${departure.id}::uuid AND "organizationId" = ${organization.id}::uuid
          AND status = 'SCHEDULED' AND "startsAt" > now() AND NOT "isPrivate"
          AND "seatsTaken" + ${people} <= capacity
        RETURNING capacity`;
  const capacity = taken[0]?.capacity;
  if (capacity === undefined) {
    throw await seatRefusal(tx, departure.id, input.isPrivate, people);
  }

  const booking = await tx.booking.create({
    data: {
      organizationId: organization.id,
      departureId: departure.id,
      idempotencyKey: input.idempotencyKey,
      reference: newReference(),
      status: 'CONFIRMED',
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
          toStatus: 'CONFIRMED',
          changedById: actorId,
        },
      },
    },
    select: { id: true },
  });
  return loadDetail(tx, organization, booking.id);
}

/** Bookings whose departure starts on the local dates `from` to `to`, earliest first. */
export async function listBookings(
  db: PrismaClient,
  organization: BookingOrganization,
  query: z.output<typeof listBookingsQuerySchema>,
): Promise<{ bookings: Booking[]; truncated: boolean }> {
  const rows = await db.booking.findMany({
    where: {
      organizationId: organization.id,
      departure: {
        startsAt: localRange(query.from, query.to, organization.timezone),
        ...(query.serviceId ? { serviceId: query.serviceId } : {}),
      },
      ...(query.departureId ? { departureId: query.departureId } : {}),
      ...(query.status ? { status: query.status } : {}),
    },
    select: SELECT,
    orderBy: [{ departure: { startsAt: 'asc' } }, { createdAt: 'asc' }, { id: 'asc' }],
    take: BOOKINGS_LIST_MAX + 1,
  });
  const shown = rows.slice(0, BOOKINGS_LIST_MAX);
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
    truncated: rows.length > BOOKINGS_LIST_MAX,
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
  departureId: string;
  seatsHeld: number;
  isPrivate: boolean;
  startsAt: Date;
}

/** Locks the booking row for the rest of the transaction; null when not in this organization. */
export async function lockBooking(
  tx: Tx,
  organization: BookingOrganization,
  bookingId: string,
): Promise<LockedBooking | null> {
  const [row] = await tx.$queryRaw<LockedBooking[]>`
    SELECT b.status::text AS status, b.currency, b."departureId", b."seatsHeld", b."isPrivate", d."startsAt"
    FROM booking b JOIN departure d ON d.id = b."departureId"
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
    // Give back exactly the seats it held; a private booking frees the whole departure.
    const released = await tx.$executeRaw`
      UPDATE departure
      SET "seatsTaken" = "seatsTaken" - ${locked.seatsHeld},
          "isPrivate" = "isPrivate" AND NOT ${locked.isPrivate},
          "updatedAt" = now()
      WHERE id = ${locked.departureId}::uuid AND "organizationId" = ${organization.id}::uuid`;
    if (released !== 1) throw new Error('Departure of a booking was not found');
    return { booking: await loadDetail(tx, organization, bookingId), changed: true };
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
      throw new DomainError('CONFLICT', 'This departure has not started yet.');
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
