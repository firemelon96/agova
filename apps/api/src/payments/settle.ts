import { GatewayError, type GatewayCheckout } from '@agova/payments';
import { lockBooking, type Tx } from '../bookings/bookings';
import { heldByPackage, packageDays, packageWindowFree } from '../bookings/package-window';
import { retakeRental } from '../bookings/rentals';
import { retakeStay } from '../bookings/stays';
import { isDateOpen } from '../departures/open-dates';

// Applying a paid checkout to its payment and booking (ADR-0005). Shared by the webhook (part 5)
// and the hold sweep (part 6), which asks PayMongo when a webhook has not arrived. Always inside
// the caller's transaction.

export type SettleOutcome =
  | 'UNKNOWN_CHECKOUT'
  | 'NO_PAID_PAYMENT'
  | 'AMOUNT_MISMATCH'
  | 'ALREADY_PAID'
  | 'CONFIRMED'
  | 'CONFIRMED_LATE'
  | 'RECORDED'
  | 'REFUND_DUE';

export interface SettleResult {
  outcome: SettleOutcome;
  bookingId?: string;
  paymentId?: string;
}

/** A failed gateway call, for the log: its kind and PayMongo's code, never its message. */
export const gatewayFailure = (err: unknown) =>
  err instanceof GatewayError
    ? { errorName: err.name, kind: err.kind, status: err.status, providerCode: err.providerCode }
    : { errorName: err instanceof Error ? err.name : typeof err };

export const LATE_RENTAL_REASON = 'Deposit paid after the hold ended; items taken again.';
export const LATE_STAY_REASON = 'Deposit paid after the hold ended; rooms taken again.';
export const LATE_CONFIRMATION_REASON = 'Deposit paid after the hold ended; seats taken again.';

/**
 * Finds the payment by its checkout within the organization, locks the booking, then the payment.
 *
 * A paid checkout:
 * - its amount and currency must equal the payment's, or nothing changes (logged for staff);
 * - the payment becomes SUCCEEDED with its method, time and the provider's payment id;
 * - a PENDING booking becomes CONFIRMED and its hold ends;
 * - an EXPIRED booking takes its seats again if they are free and the tour still runs on its date
 *   (CONFIRMED), else stays EXPIRED; a rental booking, its items in the same way,
 *   and a stay, its rooms;
 * - a CANCELLED booking stays cancelled.
 * In the last two cases the money shows as owed back ("Refund due", from the payment summary).
 */
export async function applyPaidCheckout(
  tx: Tx,
  organizationId: string,
  paid: GatewayCheckout,
): Promise<SettleResult> {
  const attempt = await tx.payment.findFirst({
    where: { organizationId, provider: 'PAYMONGO', providerReference: paid.checkoutId },
    select: { id: true, bookingId: true },
  });
  if (!attempt) return { outcome: 'UNKNOWN_CHECKOUT' };
  const ids = { bookingId: attempt.bookingId, paymentId: attempt.id };
  if (!paid.payment) return { outcome: 'NO_PAID_PAYMENT', ...ids };

  // The booking first, as every change to a booking or its payments does.
  const booking = await lockBooking(tx, { id: organizationId }, attempt.bookingId);
  if (!booking) return { outcome: 'UNKNOWN_CHECKOUT' };
  const payment = await tx.payment.findUniqueOrThrow({
    where: { id: attempt.id },
    select: { status: true, amount: true, currency: true },
  });
  if (payment.status === 'SUCCEEDED') return { outcome: 'ALREADY_PAID', ...ids };
  if (payment.amount !== paid.payment.amount || payment.currency !== paid.payment.currency) {
    return { outcome: 'AMOUNT_MISMATCH', ...ids };
  }

  await tx.payment.update({
    where: { id: attempt.id },
    data: {
      status: 'SUCCEEDED',
      method: paid.payment.method,
      receivedAt: paid.payment.paidAt ?? new Date(),
      reference: paid.payment.id.slice(0, 100),
    },
  });

  if (booking.status === 'PENDING') {
    await confirm(tx, attempt.bookingId, 'PENDING', null);
    return { outcome: 'CONFIRMED', ...ids };
  }
  if (booking.status === 'EXPIRED') {
    // A rental booking's units went back with its hold (ADR-0021): any free ones are taken again,
    // with the rules of a new booking. Holds are placed only for a confirmed or pending booking.
    if (booking.departureId === null) {
      const { rentalPeriodUnit } = await tx.booking.findUniqueOrThrow({
        where: { id: attempt.bookingId },
        select: { rentalPeriodUnit: true },
      });
      const isStay = rentalPeriodUnit === 'NIGHT';
      const units = await (isStay ? retakeStay : retakeRental)(
        tx,
        organizationId,
        attempt.bookingId,
      );
      if (!units) return { outcome: 'REFUND_DUE', ...ids };
      await confirm(
        tx,
        attempt.bookingId,
        'EXPIRED',
        isStay ? LATE_STAY_REASON : LATE_RENTAL_REASON,
      );
      await units.hold();
      return { outcome: 'CONFIRMED_LATE', ...ids };
    }
    // The hold ended and its seats went back: take them again only if they are still free,
    // with the same guards as a new booking (a private trip needs the departure empty; on a
    // package tour, the rules of ADR-0014 decision 5).
    const onDeparture = { ...booking, departureId: booking.departureId };
    if (!(await packageAllows(tx, organizationId, onDeparture))) {
      return { outcome: 'REFUND_DUE', ...ids };
    }
    // A date closed (or a weekday made non-operating) since the hold ended takes no seats, as for
    // a new booking (ADR-0015): the money is owed back (owner decision, 2026-12-12).
    if (!(await dateStillOpen(tx, organizationId, booking.departureId))) {
      return { outcome: 'REFUND_DUE', ...ids };
    }
    const retaken = booking.isPrivate
      ? await tx.$executeRaw`
          UPDATE departure
          SET "seatsTaken" = capacity, "isPrivate" = true, "updatedAt" = now()
          WHERE id = ${booking.departureId}::uuid AND "organizationId" = ${organizationId}::uuid
            AND status = 'SCHEDULED' AND "startsAt" > now() AND NOT "isPrivate"
            AND "seatsTaken" = 0`
      : await tx.$executeRaw`
          UPDATE departure
          SET "seatsTaken" = "seatsTaken" + ${booking.seatsHeld}, "updatedAt" = now()
          WHERE id = ${booking.departureId}::uuid AND "organizationId" = ${organizationId}::uuid
            AND status = 'SCHEDULED' AND "startsAt" > now() AND NOT "isPrivate"
            AND "seatsTaken" + ${booking.seatsHeld} <= capacity`;
    if (retaken === 1) {
      await confirm(tx, attempt.bookingId, 'EXPIRED', LATE_CONFIRMATION_REASON);
      return { outcome: 'CONFIRMED_LATE', ...ids };
    }
    return { outcome: 'REFUND_DUE', ...ids };
  }
  if (booking.status === 'CANCELLED') return { outcome: 'REFUND_DUE', ...ids };
  return { outcome: 'RECORDED', ...ids };
}

/**
 * On a package tour, whether a late booking may take its seats again: a private one needs the
 * other departures during its days free (locked in id order), a shared one needs no private
 * package holding them. Locks the departure first, as the guarded update would.
 */
async function packageAllows(
  tx: Tx,
  organizationId: string,
  booking: { departureId: string; isPrivate: boolean },
): Promise<boolean> {
  const departure = await tx.departure.findFirst({
    where: { id: booking.departureId, organizationId },
    select: {
      id: true,
      serviceId: true,
      startsAt: true,
      service: { select: { tourType: true, durationDays: true } },
    },
  });
  const days = departure ? packageDays(departure.service) : null;
  if (!departure || days === null) return true;
  // The service first, as a new booking locks it (exclusively for a private one).
  if (booking.isPrivate) {
    await tx.$queryRaw`SELECT id FROM service WHERE id = ${departure.serviceId}::uuid FOR UPDATE`;
    return packageWindowFree(tx, organizationId, departure, days);
  }
  await tx.$queryRaw`SELECT id FROM service WHERE id = ${departure.serviceId}::uuid FOR SHARE`;
  await tx.$queryRaw`SELECT id FROM departure WHERE id = ${departure.id}::uuid FOR UPDATE`;
  return !(await heldByPackage(tx, organizationId, departure, days));
}

/**
 * Whether the tour still runs on the departure's local date. Under the service row's shared lock,
 * which closing a date takes exclusively, as a new booking checks it (checkDateOpen). A package
 * tour's lock was taken already (packageAllows); taking it again in the same transaction does not
 * wait.
 */
async function dateStillOpen(
  tx: Tx,
  organizationId: string,
  departureId: string,
): Promise<boolean> {
  const departure = await tx.departure.findFirst({
    where: { id: departureId, organizationId },
    select: {
      startsAt: true,
      service: { select: { id: true, kind: true, operatingWeekdays: true } },
    },
  });
  const organization = await tx.organization.findUnique({
    where: { id: organizationId },
    select: { timezone: true },
  });
  if (!departure || !organization) return false;
  await tx.$queryRaw`SELECT id FROM service WHERE id = ${departure.service.id}::uuid FOR SHARE`;
  return isDateOpen(
    tx,
    organizationId,
    departure.service,
    departure.startsAt,
    organization.timezone,
  );
}

async function confirm(
  tx: Tx,
  bookingId: string,
  fromStatus: 'PENDING' | 'EXPIRED',
  reason: string | null,
): Promise<void> {
  await tx.booking.update({
    where: { id: bookingId },
    data: {
      status: 'CONFIRMED',
      holdExpiresAt: null,
      statusChanges: { create: { fromStatus, toStatus: 'CONFIRMED', reason, changedById: null } },
    },
  });
}

/** Outcomes that need staff (money that does not match, or money owed back), and worth a look. */
export function settleLogLevel(outcome: SettleOutcome | 'DUPLICATE' | 'IGNORED') {
  if (outcome === 'AMOUNT_MISMATCH' || outcome === 'REFUND_DUE') return 'error' as const;
  if (outcome === 'UNKNOWN_CHECKOUT' || outcome === 'RECORDED') return 'warn' as const;
  return 'info' as const;
}

/** Whether the booking was confirmed now: the business is told (the email after the commit). */
export const confirmedNow = <T extends { outcome: string; bookingId?: string }>(
  result: T,
): result is T & { bookingId: string } =>
  (result.outcome === 'CONFIRMED' || result.outcome === 'CONFIRMED_LATE') &&
  result.bookingId !== undefined;
