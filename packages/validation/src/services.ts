import { z } from 'zod';
import { isOneLine, NO_LINE_BREAKS } from './organizations';

// Service catalog (ADR-0004, booking slice 1). Amounts are whole minor units (centavos for PHP)
// of the organization's currency. The database checks the same limits.

let currencyCodes: Set<string> | undefined;

/**
 * ISO 4217 codes this runtime knows that have exactly two decimal places, like PHP. Amounts are
 * stored as hundredths, so currencies with 0 or 3 decimals (JPY, KWD) would be misread; the
 * X-codes (gold, test and fund codes) are not money a business charges in.
 */
export function isCurrencyCode(value: string): boolean {
  currencyCodes ??= new Set(
    Intl.supportedValuesOf('currency').filter(
      (code) =>
        !code.startsWith('X') &&
        new Intl.NumberFormat('en', { style: 'currency', currency: code }).resolvedOptions()
          .maximumFractionDigits === 2,
    ),
  );
  return currencyCodes.has(value);
}

/** The currency new organizations get when none is given: the Palawan pilot's. */
export const DEFAULT_ORGANIZATION_CURRENCY = 'PHP';

export const currencySchema = z
  .string()
  .trim()
  .toUpperCase()
  .refine(isCurrencyCode, 'Use an ISO 4217 code of a currency with two decimals, such as PHP');

/** Largest amount of one price or fee, in minor units (1,000,000.00 in a two-decimal currency). */
export const MONEY_MAX_MINOR = 100_000_000;

/** Largest amount one booking may total, and one payment may be, in minor units (10,000,000.00). */
export const BOOKING_AMOUNT_MAX_MINOR = 1_000_000_000;

/** Trimmed text on one line, at most `max` characters. */
export function oneLineText(max: number) {
  return z
    .string()
    .trim()
    .max(max, `Use at most ${max} characters.`)
    .refine(isOneLine, NO_LINE_BREAKS);
}

/** Trimmed text, line breaks allowed, at most `max` characters. */
export function multiLineText(max: number) {
  return z
    .string()
    .trim()
    .max(max, `Use at most ${max} characters.`)
    .refine((value) => isSafeText(value), UNSAFE_TEXT_MESSAGE);
}

/** A price or fee in minor units. */
export const moneySchema = z
  .int('Enter a whole number of centavos.')
  .min(0, 'Use zero or more.')
  .max(MONEY_MAX_MINOR, 'This amount is too large.');

export const SERVICE_NAME_MAX_LENGTH = 200;
export const SERVICE_DESCRIPTION_MAX_LENGTH = 5000;
export const SERVICE_DURATION_MAX_MINUTES = 7 * 24 * 60;
export const CAPACITY_MAX = 500;
export const SERVICE_FEES_MAX = 10;
export const FEE_NAME_MAX_LENGTH = 100;
/** Services one organization may have, archived ones included. Also bounds the list response. */
export const SERVICES_PER_ORGANIZATION_MAX = 200;

// Control characters other than line breaks and tabs, line and paragraph separators, and every
// invisible formatting character (direction marks and overrides, zero-width spaces, the tag
// characters that can hide text): they make text read differently from how it is stored.
// Zero-width joiners stay allowed: emoji and some scripts need them (security review, 2026-12-08).
const UNSAFE_TEXT = /(?![\n\r\t\u200C\u200D])[\p{Cc}\p{Cf}\u2028\u2029]/u;

/** Whether multi-line text is free of control and invisible formatting characters. */
export function isSafeText(value: string): boolean {
  return !UNSAFE_TEXT.test(value);
}
export const UNSAFE_TEXT_MESSAGE = 'Remove control and invisible formatting characters.';

export const serviceStatusSchema = z.enum(['DRAFT', 'PUBLISHED', 'ARCHIVED']);
export type ServiceStatus = z.infer<typeof serviceStatusSchema>;

/** INSTANT: guest bookings confirm at once (or when paid). ON_REQUEST: the business approves. */
export const confirmationModeSchema = z.enum(['INSTANT', 'ON_REQUEST']);
export type ConfirmationMode = z.infer<typeof confirmationModeSchema>;

/** INCLUDED: part of the price, shown for information. PAY_ON_DAY: collected on the day. */
export const feeCollectionSchema = z.enum(['INCLUDED', 'PAY_ON_DAY']);
export type FeeCollection = z.infer<typeof feeCollectionSchema>;

export const serviceIdSchema = z.uuid();

/** Deposit guests pay online when booking, as a share of the price (ADR-0005; checked in the DB). */
export const DEPOSIT_PERCENT_MIN = 1;
export const DEPOSIT_PERCENT_MAX = 100;

/** Null: no deposit; guests pay on the day. */
export const depositPercentSchema = z
  .int('Enter a whole percentage.')
  .min(DEPOSIT_PERCENT_MIN, `Use at least ${DEPOSIT_PERCENT_MIN}%.`)
  .max(DEPOSIT_PERCENT_MAX, `Use at most ${DEPOSIT_PERCENT_MAX}%.`)
  .nullable();

export const serviceNameSchema = z
  .string()
  .trim()
  .min(1, 'Enter the service name.')
  .max(SERVICE_NAME_MAX_LENGTH, `Use at most ${SERVICE_NAME_MAX_LENGTH} characters.`)
  .refine(isOneLine, NO_LINE_BREAKS);

export const serviceDescriptionSchema = z
  .string()
  .trim()
  .max(SERVICE_DESCRIPTION_MAX_LENGTH, `Use at most ${SERVICE_DESCRIPTION_MAX_LENGTH} characters.`)
  .refine(isSafeText, UNSAFE_TEXT_MESSAGE);

const serviceFields = {
  name: serviceNameSchema,
  description: serviceDescriptionSchema,
  confirmationMode: confirmationModeSchema,
  durationMinutes: z
    .int('Enter whole minutes.')
    .min(1, 'Use at least 1 minute.')
    .max(SERVICE_DURATION_MAX_MINUTES, 'Use at most 7 days.'),
  defaultCapacity: z
    .int('Enter a whole number.')
    .min(1, 'Use at least 1 seat.')
    .max(CAPACITY_MAX, `Use at most ${CAPACITY_MAX} seats.`),
  adultPrice: moneySchema,
  /** Null: the service does not take children. */
  childPrice: moneySchema.nullable(),
  /** Null: the service does not take infants. */
  infantPrice: moneySchema.nullable(),
  /** Null: no private option. Otherwise one group's price for every seat of a departure. */
  privatePrice: moneySchema.nullable(),
  /**
   * Null: no deposit. Otherwise the share of the price (not fees paid on the day) guests pay
   * online when booking, rounded up (ADR-0005). Needs a connected PayMongo account.
   */
  depositPercent: depositPercentSchema,
};

/** POST /api/v1/organizations/:organizationId/services */
export const createServiceRequestSchema = z.object({
  ...serviceFields,
  description: serviceFields.description.default(''),
  confirmationMode: serviceFields.confirmationMode.default('INSTANT'),
  childPrice: serviceFields.childPrice.default(null),
  infantPrice: serviceFields.infantPrice.default(null),
  privatePrice: serviceFields.privatePrice.default(null),
  depositPercent: serviceFields.depositPercent.default(null),
});
export type CreateServiceRequest = z.input<typeof createServiceRequestSchema>;

/** PATCH /api/v1/organizations/:organizationId/services/:serviceId: only the fields given change. */
export const updateServiceRequestSchema = z
  .object(serviceFields)
  .partial()
  .refine((value) => Object.keys(value).length > 0, 'Change at least one field.');
export type UpdateServiceRequest = z.input<typeof updateServiceRequestSchema>;

export const feeNameSchema = z
  .string()
  .trim()
  .min(1, 'Enter the fee name.')
  .max(FEE_NAME_MAX_LENGTH, `Use at most ${FEE_NAME_MAX_LENGTH} characters.`)
  .refine(isOneLine, NO_LINE_BREAKS);

export const serviceFeeInputSchema = z.object({
  name: feeNameSchema,
  /** Per person; applies to adults and children, not infants (ADR-0004). */
  amount: moneySchema,
  collection: feeCollectionSchema,
});

/** PUT /api/v1/organizations/:organizationId/services/:serviceId/fees: replaces the list, in order. */
export const replaceServiceFeesRequestSchema = z.object({
  fees: z
    .array(serviceFeeInputSchema)
    .max(SERVICE_FEES_MAX, `Use at most ${SERVICE_FEES_MAX} fees.`),
});
export type ReplaceServiceFeesRequest = z.input<typeof replaceServiceFeesRequestSchema>;

export const serviceFeeSchema = serviceFeeInputSchema.extend({ id: z.uuid() });
export type ServiceFee = z.infer<typeof serviceFeeSchema>;

export const serviceSchema = z.object({
  id: serviceIdSchema,
  name: z.string(),
  description: z.string(),
  status: serviceStatusSchema,
  confirmationMode: confirmationModeSchema,
  durationMinutes: z.int(),
  defaultCapacity: z.int(),
  adultPrice: z.int(),
  childPrice: z.int().nullable(),
  infantPrice: z.int().nullable(),
  privatePrice: z.int().nullable(),
  depositPercent: z.int().nullable(),
  fees: z.array(serviceFeeSchema),
  createdAt: z.iso.datetime({ offset: true }),
  updatedAt: z.iso.datetime({ offset: true }),
});
export type Service = z.infer<typeof serviceSchema>;

/** GET .../services: every service of the organization, archived ones included, by name. */
export const servicesResponseSchema = z.object({ services: z.array(serviceSchema) });
export type ServicesResponse = z.infer<typeof servicesResponseSchema>;

/** GET, POST (201), PATCH .../services/:serviceId, publish, archive, PUT .../fees. */
export const serviceResponseSchema = z.object({ service: serviceSchema });
export type ServiceResponse = z.infer<typeof serviceResponseSchema>;
