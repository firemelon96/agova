import { z } from 'zod';
import { BOOKING_AMOUNT_MAX_MINOR, multiLineText, oneLineText } from './services';

// Payments (ADR-0004 rule 7, booking slice 1, part 6). Staff record money received offline
// (GCash, Maya, bank transfer, cash) and owners and admins record refunds and void mistakes.
// Gateway payments share these records from slice 3 (ADR-0005). Amounts are minor units.

/** Payments and refunds one booking may have, voided ones included. */
export const PAYMENTS_PER_BOOKING_MAX = 50;
export const PAYMENT_REFERENCE_MAX_LENGTH = 100;
export const PAYMENT_NOTE_MAX_LENGTH = 500;
export const PAYMENT_VOID_REASON_MAX_LENGTH = 200;
/** How far back a payment's received time may be, in days. */
export const PAYMENT_BACKDATE_MAX_DAYS = 365;

export const paymentIdSchema = z.uuid();
export const paymentKindSchema = z.enum(['PAYMENT', 'REFUND']);
export type PaymentKind = z.infer<typeof paymentKindSchema>;
/** SAD §12.2, per payment. Recorded payments are SUCCEEDED when saved. */
export const paymentStatusSchema = z.enum([
  'PENDING',
  'SUCCEEDED',
  'FAILED',
  'CANCELLED',
  'EXPIRED',
]);
export type PaymentStatus = z.infer<typeof paymentStatusSchema>;
/** MANUAL: recorded by staff. PAYMONGO: paid online to the business's own account (ADR-0005). */
export const paymentProviderSchema = z.enum(['MANUAL', 'PAYMONGO']);
export type PaymentProvider = z.infer<typeof paymentProviderSchema>;
/** How staff record money received offline (ADR-0004). */
export const recordablePaymentMethodSchema = z.enum([
  'CASH',
  'GCASH',
  'MAYA',
  'BANK_TRANSFER',
  'OTHER',
]);
export type RecordablePaymentMethod = z.infer<typeof recordablePaymentMethodSchema>;
/**
 * Any payment's method: recorded ones, plus CARD and QRPH (QR Ph), which only the gateway reports
 * (ADR-0005).
 */
export const paymentMethodSchema = z.enum([
  ...recordablePaymentMethodSchema.options,
  'CARD',
  'QRPH',
]);
export type PaymentMethod = z.infer<typeof paymentMethodSchema>;

/**
 * Where a booking stands with money, from its balance: what it is charged (its total, or nothing
 * once cancelled or expired) less what was paid net of refunds. PAID means nothing is owed either
 * way; OVERPAID means the business owes the guest a refund.
 */
export const bookingPaymentStatusSchema = z.enum(['UNPAID', 'PARTIAL', 'PAID', 'OVERPAID']);
export type BookingPaymentStatus = z.infer<typeof bookingPaymentStatusSchema>;

export const bookingPaymentSummarySchema = z.object({
  /** The booking's total, or 0 once it is cancelled or expired. */
  amountDue: z.int(),
  /** Payments that count: succeeded and not voided. */
  paidAmount: z.int(),
  /** Refunds that count. */
  refundedAmount: z.int(),
  /** amountDue − (paidAmount − refundedAmount). Negative: owed to the guest. */
  balanceAmount: z.int(),
  status: bookingPaymentStatusSchema,
});
export type BookingPaymentSummary = z.infer<typeof bookingPaymentSummarySchema>;

const personRefSchema = z.object({ id: z.string(), name: z.string() }).nullable();

export const paymentSchema = z.object({
  id: paymentIdSchema,
  kind: paymentKindSchema,
  status: paymentStatusSchema,
  provider: paymentProviderSchema,
  /** Null only for an online payment not made yet. */
  method: paymentMethodSchema.nullable(),
  amount: z.int(),
  currency: z.string(),
  reference: z.string(),
  note: z.string(),
  /** Null only for an online payment not made yet. */
  receivedAt: z.iso.datetime().nullable(),
  recordedBy: personRefSchema,
  voided: z.object({ at: z.iso.datetime(), by: personRefSchema, reason: z.string() }).nullable(),
  createdAt: z.iso.datetime(),
});
export type Payment = z.infer<typeof paymentSchema>;

/**
 * POST .../bookings/:bookingId/payments (any role) and .../refunds (owners and admins): money
 * received from, or given back to, the guest.
 */
export const recordPaymentRequestSchema = z.object({
  /** A new UUID per payment; a retry with the same key returns the payment already recorded. */
  idempotencyKey: z.uuid('Send a new UUID as the idempotency key.'),
  amount: z
    .int('Enter a whole number of centavos.')
    .min(1, 'Enter an amount above zero.')
    .max(BOOKING_AMOUNT_MAX_MINOR, 'This amount is too large.'),
  method: recordablePaymentMethodSchema,
  /** For example the GCash or bank reference number. */
  reference: oneLineText(PAYMENT_REFERENCE_MAX_LENGTH).default(''),
  note: multiLineText(PAYMENT_NOTE_MAX_LENGTH).default(''),
  /** When the money changed hands. Defaults to now; at most a year back, never ahead. */
  receivedAt: z.iso.datetime({ offset: true }).optional(),
});
export type RecordPaymentRequest = z.input<typeof recordPaymentRequestSchema>;

/** POST .../bookings/:bookingId/payments/:paymentId/void (owners and admins). */
export const voidPaymentRequestSchema = z.object({
  reason: oneLineText(PAYMENT_VOID_REASON_MAX_LENGTH).min(1, 'Give a reason for voiding.'),
});
export type VoidPaymentRequest = z.input<typeof voidPaymentRequestSchema>;
