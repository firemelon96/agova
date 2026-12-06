import type { BookingPaymentSummary, BookingStatus } from '@agova/validation';

/** Statuses whose bookings are no longer charged: what was paid is owed back. */
const NOT_CHARGED: readonly BookingStatus[] = ['CANCELLED', 'EXPIRED'];

/**
 * Where a booking stands with money (SAD §12.2: separate from its status). `paid` and
 * `refunded` count only payments that succeeded and were not voided.
 */
export function paymentSummary(
  booking: { status: BookingStatus; totalAmount: number },
  paid: number,
  refunded: number,
): BookingPaymentSummary {
  const amountDue = NOT_CHARGED.includes(booking.status) ? 0 : booking.totalAmount;
  const balanceAmount = amountDue - (paid - refunded);
  const status =
    balanceAmount < 0
      ? 'OVERPAID'
      : balanceAmount === 0
        ? 'PAID'
        : paid - refunded > 0
          ? 'PARTIAL'
          : 'UNPAID';
  return { amountDue, paidAmount: paid, refundedAmount: refunded, balanceAmount, status };
}
