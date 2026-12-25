import { z } from 'zod';
import { localDateSchema } from './departures';
import {
  depositPercentSchema,
  moneySchema,
  oneLineText,
  serviceDescriptionSchema,
  serviceIdSchema,
  serviceNameSchema,
} from './services';

// Rentals (ADR-0021): the requests that make and change a rental's settings (decision 5). A
// rental has its own form and endpoints; the service list, publishing, archiving and closed
// dates are shared with tours and transfers.

export const RENTAL_ITEMS_MAX = 200;
export const RENTAL_GUESTS_PER_ITEM_MAX = 20;
export const RENTAL_MIN_HOURS_MAX = 24;
export const RENTAL_MIN_DAYS_MAX = 7;
export const RENTAL_TEXT_MAX_LENGTH = 200;
/** Opening and closing times are on the hour or the half hour. */
export const RENTAL_TIME_STEP_MINUTES = 30;

const halfHour = (min: number, max: number) =>
  z
    .int('Pick a time.')
    .min(min, 'Pick a time.')
    .max(max, 'Pick a time.')
    .refine((m) => m % RENTAL_TIME_STEP_MINUTES === 0, 'Use the hour or the half hour.');

/** Empty means none. */
const optionalLine = oneLineText(RENTAL_TEXT_MAX_LENGTH)
  .transform((value) => (value === '' ? null : value))
  .nullable()
  .transform((value) => value ?? null);

const rentalFields = {
  name: serviceNameSchema,
  description: serviceDescriptionSchema,
  itemCount: z
    .int('Enter a whole number.')
    .min(1, 'Have at least 1.')
    .max(RENTAL_ITEMS_MAX, `Use at most ${RENTAL_ITEMS_MAX}.`),
  guestsPerUnit: z
    .int('Enter a whole number.')
    .min(1, 'Use at least 1 guest.')
    .max(RENTAL_GUESTS_PER_ITEM_MAX, `Use at most ${RENTAL_GUESTS_PER_ITEM_MAX} guests.`),
  /** Null: not rented by the hour. */
  hourlyPrice: moneySchema.nullable(),
  /** Null: not rented by the day. */
  dailyPrice: moneySchema.nullable(),
  minHours: z
    .int('Enter whole hours.')
    .min(1, 'Use at least 1 hour.')
    .max(RENTAL_MIN_HOURS_MAX, `Use at most ${RENTAL_MIN_HOURS_MAX} hours.`)
    .nullable(),
  minDays: z
    .int('Enter whole days.')
    .min(1, 'Use at least 1 day.')
    .max(RENTAL_MIN_DAYS_MAX, `Use at most ${RENTAL_MIN_DAYS_MAX} days.`)
    .nullable(),
  opensAtMinute: halfHour(0, 1440 - RENTAL_TIME_STEP_MINUTES),
  closesAtMinute: halfHour(RENTAL_TIME_STEP_MINUTES, 1440),
  place: oneLineText(RENTAL_TEXT_MAX_LENGTH).min(1, 'Enter where guests pick up and return.'),
  heldAtPickup: optionalLine,
  depositPercent: depositPercentSchema,
};

/** A rental's settings, each checked alone; the rules across them are rentalConfigIssues. */
export const rentalFieldsSchema = z.object(rentalFields);

export interface RentalConfig {
  hourlyPrice: number | null;
  dailyPrice: number | null;
  minHours: number | null;
  minDays: number | null;
  opensAtMinute: number;
  closesAtMinute: number;
}

export interface RentalIssue {
  path: keyof RentalConfig;
  message: string;
}

/**
 * The rules across a rental's settings (decisions 5 and 6): rented by the hour, the day or both,
 * each with its price and shortest rental; open before it closes; the shortest hour rental fits
 * between opening and closing. The database checks the same (service_rental_check).
 */
export function rentalConfigIssues(c: RentalConfig): RentalIssue[] {
  const issues: RentalIssue[] = [];
  if (c.hourlyPrice === null && c.dailyPrice === null) {
    issues.push({ path: 'hourlyPrice', message: 'Rent it by the hour, by the day or both.' });
  }
  if (c.hourlyPrice !== null && c.minHours === null) {
    issues.push({ path: 'minHours', message: 'Enter the shortest rental in hours.' });
  }
  if (c.hourlyPrice === null && c.minHours !== null) {
    issues.push({ path: 'hourlyPrice', message: 'Enter the price per hour.' });
  }
  if (c.dailyPrice !== null && c.minDays === null) {
    issues.push({ path: 'minDays', message: 'Enter the shortest rental in days.' });
  }
  if (c.dailyPrice === null && c.minDays !== null) {
    issues.push({ path: 'dailyPrice', message: 'Enter the price per day.' });
  }
  if (c.closesAtMinute <= c.opensAtMinute) {
    issues.push({ path: 'closesAtMinute', message: 'Close after it opens.' });
  } else if (c.minHours !== null && c.minHours * 60 > c.closesAtMinute - c.opensAtMinute) {
    issues.push({
      path: 'minHours',
      message: 'The shortest hour rental must fit between opening and closing.',
    });
  }
  return issues;
}

/** A rental's stored minutes: its shortest rental, by the hour when it is rented by the hour. */
export function rentalDurationMinutes(c: Pick<RentalConfig, 'minHours' | 'minDays'>): number {
  if (c.minHours !== null) return c.minHours * 60;
  return (c.minDays ?? 1) * 1440;
}

/** POST /api/v1/organizations/:organizationId/services/rentals */
export const createRentalRequestSchema = z
  .object({
    ...rentalFields,
    description: rentalFields.description.default(''),
    hourlyPrice: rentalFields.hourlyPrice.default(null),
    dailyPrice: rentalFields.dailyPrice.default(null),
    minHours: rentalFields.minHours.default(null),
    minDays: rentalFields.minDays.default(null),
    heldAtPickup: rentalFields.heldAtPickup.default(null),
    depositPercent: rentalFields.depositPercent.default(null),
  })
  .superRefine((value, ctx) => {
    for (const issue of rentalConfigIssues(value)) {
      ctx.addIssue({ code: 'custom', path: [issue.path], message: issue.message });
    }
  });
export type CreateRentalRequest = z.input<typeof createRentalRequestSchema>;

/**
 * PATCH .../services/:serviceId/rental: only the fields given change. The rules across fields
 * (rentalConfigIssues) are checked by the API on the rental with them applied.
 */
export const updateRentalRequestSchema = z
  .object(rentalFields)
  .partial()
  .refine((value) => Object.keys(value).length > 0, 'Change at least one field.');
export type UpdateRentalRequest = z.input<typeof updateRentalRequestSchema>;

export const rentalOutageIdSchema = z.uuid();

/** Some of a rental's items out of use (ADR-0021 decisions 13-19; requests in rental-outages.ts). */
export const rentalOutageSchema = z.object({
  id: rentalOutageIdSchema,
  serviceId: serviceIdSchema,
  count: z.int(),
  state: z.enum(['PAST', 'NOW', 'PLANNED']),
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime().nullable(),
  /** The first and last local days it touches; no last day until further notice. */
  startDate: localDateSchema,
  lastDate: localDateSchema.nullable(),
  note: z.string(),
});
export type RentalOutage = z.infer<typeof rentalOutageSchema>;
