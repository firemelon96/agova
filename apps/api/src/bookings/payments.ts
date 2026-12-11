import type { PrismaClient } from '@agova/db';
import {
  BOOKING_AMOUNT_MAX_MINOR,
  PAYMENT_BACKDATE_MAX_DAYS,
  PAYMENTS_PER_BOOKING_MAX,
  type BookingDetail,
  type PaymentKind,
  type recordPaymentRequestSchema,
} from '@agova/validation';
import type { z } from 'zod';
import { DomainError } from '../http';
import {
  loadDetail,
  lockBooking,
  paymentSums,
  STATUS_LABEL,
  type BookingOrganization,
} from './bookings';

// Recorded payments and refunds (ADR-0004 rule 7, booking slice 1, part 6). Every change locks
// the booking row first, so the sums a refund or void is checked against cannot change under it.
// Recorded payments are SUCCEEDED when saved; a mistake is voided, never deleted.

/** How far ahead of the server's clock a received time may be, for clocks slightly out. */
const CLOCK_SKEW_MS = 5 * 60 * 1000;

function money(minor: number, currency: string): string {
  return `${(minor / 100).toLocaleString('en', { minimumFractionDigits: 2 })} ${currency}`;
}

function receivedTime(input: string | undefined): Date {
  const now = Date.now();
  if (input === undefined) return new Date(now);
  const at = new Date(input);
  if (at.getTime() > now + CLOCK_SKEW_MS) {
    throw new DomainError('BAD_REQUEST', 'The received time is in the future.');
  }
  if (at.getTime() < now - PAYMENT_BACKDATE_MAX_DAYS * 86400000) {
    throw new DomainError('BAD_REQUEST', 'Use a received time within the last year.');
  }
  return at;
}

export const REQUEST_WAITING_PAYMENT_MESSAGE =
  'This request is waiting for an answer. Approve or decline it before recording a payment.';

/**
 * Records money received from the guest (PAYMENT, any role) or given back (REFUND, owners and
 * admins). A refund cannot exceed what was paid. A request repeating an idempotency key gets the
 * booking as that key left it (`replayed: true`).
 */
export async function recordPayment(
  db: PrismaClient,
  organization: BookingOrganization,
  actorId: string,
  bookingId: string,
  kind: PaymentKind,
  input: z.output<typeof recordPaymentRequestSchema>,
): Promise<{ booking: BookingDetail; replayed: boolean }> {
  const replay = async () => {
    const existing = await db.payment.findUnique({
      where: {
        organizationId_idempotencyKey: {
          organizationId: organization.id,
          idempotencyKey: input.idempotencyKey,
        },
      },
      select: {
        bookingId: true,
        kind: true,
        amount: true,
        method: true,
        reference: true,
        note: true,
        receivedAt: true,
      },
    });
    if (!existing) return null;
    // A reused key with a different payment is a client bug: say so rather than drop the payment.
    if (
      existing.bookingId !== bookingId ||
      existing.kind !== kind ||
      existing.amount !== input.amount ||
      existing.method !== input.method ||
      existing.reference !== input.reference ||
      existing.note !== input.note ||
      (input.receivedAt !== undefined &&
        existing.receivedAt?.getTime() !== Date.parse(input.receivedAt))
    ) {
      throw new DomainError(
        'CONFLICT',
        'This idempotency key was already used for another payment.',
      );
    }
    return { booking: await loadDetail(db, organization, bookingId), replayed: true };
  };
  const earlier = await replay();
  if (earlier) return earlier;

  const receivedAt = receivedTime(input.receivedAt);
  try {
    const booking = await db.$transaction(async (tx) => {
      const locked = await lockBooking(tx, organization, bookingId);
      if (!locked) throw new DomainError('NOT_FOUND', 'Booking not found');
      // A request is answered first: approving it is what confirms it or asks for the deposit
      // (pre-pilot fix, 2026-12-09).
      if (kind === 'PAYMENT' && locked.status === 'PENDING' && locked.awaitingAnswer) {
        throw new DomainError('CONFLICT', REQUEST_WAITING_PAYMENT_MESSAGE);
      }
      if (kind === 'PAYMENT' && (locked.status === 'CANCELLED' || locked.status === 'EXPIRED')) {
        throw new DomainError(
          'CONFLICT',
          `This booking is ${STATUS_LABEL[locked.status]}. Record a refund instead.`,
        );
      }
      const count = await tx.payment.count({
        where: { bookingId, organizationId: organization.id },
      });
      if (count >= PAYMENTS_PER_BOOKING_MAX) {
        throw new DomainError(
          'CONFLICT',
          `A booking can have at most ${PAYMENTS_PER_BOOKING_MAX} payments and refunds.`,
        );
      }
      const sums = await paymentSums(tx, organization.id, bookingId);
      const net = sums.paid - sums.refunded;
      // Counted payments never total more than one booking may, so every sum fits and refunds,
      // which never exceed them, do too.
      if (kind === 'PAYMENT' && sums.paid + input.amount > BOOKING_AMOUNT_MAX_MINOR) {
        throw new DomainError(
          'BAD_REQUEST',
          'This payment would take the amount paid over the maximum.',
        );
      }
      if (kind === 'REFUND' && input.amount > net) {
        throw new DomainError(
          'CONFLICT',
          net > 0
            ? `A refund can be at most what was paid: ${money(net, locked.currency)}.`
            : 'Nothing has been paid on this booking to refund.',
        );
      }
      await tx.payment.create({
        data: {
          organizationId: organization.id,
          bookingId,
          idempotencyKey: input.idempotencyKey,
          kind,
          status: 'SUCCEEDED',
          provider: 'MANUAL',
          method: input.method,
          amount: input.amount,
          currency: locked.currency,
          reference: input.reference,
          note: input.note,
          receivedAt,
          recordedById: actorId,
        },
      });
      return loadDetail(tx, organization, bookingId);
    });
    return { booking, replayed: false };
  } catch (err) {
    // The same key may have been recorded meanwhile by a request that arrived at once.
    const made = await replay();
    if (made) return made;
    throw err;
  }
}

/**
 * Voids a recorded payment or refund entered by mistake (owners and admins). It stays on the
 * booking, marked voided, and no longer counts. A payment cannot be voided while refunds would
 * then exceed what was paid. Voiding a voided payment changes nothing.
 */
export async function voidPayment(
  db: PrismaClient,
  organization: BookingOrganization,
  actorId: string,
  bookingId: string,
  paymentId: string,
  reason: string,
): Promise<{ booking: BookingDetail; changed: boolean }> {
  return db.$transaction(async (tx) => {
    const locked = await lockBooking(tx, organization, bookingId);
    if (!locked) throw new DomainError('NOT_FOUND', 'Booking not found');
    const payment = await tx.payment.findFirst({
      where: { id: paymentId, bookingId, organizationId: organization.id },
      select: { kind: true, status: true, provider: true, amount: true, voidedAt: true },
    });
    if (!payment) throw new DomainError('NOT_FOUND', 'Payment not found');
    if (payment.voidedAt) {
      return { booking: await loadDetail(tx, organization, bookingId), changed: false };
    }
    if (payment.provider !== 'MANUAL') {
      throw new DomainError('CONFLICT', 'Gateway payments are refunded, not voided.');
    }
    if (payment.kind === 'PAYMENT') {
      const sums = await paymentSums(tx, organization.id, bookingId);
      if (sums.paid - payment.amount < sums.refunded) {
        throw new DomainError(
          'CONFLICT',
          'Refunds would then exceed what was paid. Void the refund first.',
        );
      }
    }
    await tx.payment.update({
      where: { id: paymentId, organizationId: organization.id },
      data: { voidedAt: new Date(), voidedById: actorId, voidReason: reason },
    });
    return { booking: await loadDetail(tx, organization, bookingId), changed: true };
  });
}
