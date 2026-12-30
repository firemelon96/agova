import { z } from 'zod';
import { localDateSchema } from './departures';
import { listingDetailsSchema, EMPTY_LISTING_DETAILS } from './listing-details';
import {
  depositPercentSchema,
  halfHour,
  moneySchema,
  oneLineText,
  serviceDescriptionSchema,
  serviceNameSchema,
  TIME_STEP_MINUTES,
} from './services';

// Accommodation (ADR-0022): the requests that make and change a room type or an entire house, and
// its season prices. The service list, publishing, archiving and photos are shared with the other
// kinds.

export const ROOMS_MAX = 200;
export const GUESTS_PER_ROOM_MAX = 20;
export const MIN_NIGHTS_MAX = 30;
export const REFUND_DAYS_MAX = 365;
export const ACCOMMODATION_PLACE_MAX_LENGTH = 200;
export const SEASON_NAME_MAX_LENGTH = 60;
export const SEASON_NIGHTS_MAX = 366;
export const SEASONS_PER_SERVICE_MAX = 60;

const guests = z
  .int('Enter a whole number.')
  .min(1, 'Use at least 1.')
  .max(GUESTS_PER_ROOM_MAX, `Use at most ${GUESTS_PER_ROOM_MAX}.`);

const accommodationFields = {
  name: serviceNameSchema,
  description: serviceDescriptionSchema,
  roomCount: z
    .int('Enter a whole number.')
    .min(1, 'Have at least 1.')
    .max(ROOMS_MAX, `Use at most ${ROOMS_MAX}.`),
  guestsPerRoom: guests,
  adultsIncluded: guests,
  extraAdultFee: moneySchema,
  nightlyPrice: moneySchema,
  minNights: z
    .int('Enter whole nights.')
    .min(1, 'Use at least 1 night.')
    .max(MIN_NIGHTS_MAX, `Use at most ${MIN_NIGHTS_MAX} nights.`),
  checkInMinute: halfHour(0, 1440 - TIME_STEP_MINUTES),
  checkOutMinute: halfHour(0, 1440 - TIME_STEP_MINUTES),
  place: oneLineText(ACCOMMODATION_PLACE_MAX_LENGTH).min(1, 'Enter the address.'),
  depositPercent: depositPercentSchema,
  refundDays: z
    .int('Enter whole days.')
    .min(0, 'Use zero or more.')
    .max(REFUND_DAYS_MAX, `Use at most ${REFUND_DAYS_MAX} days.`)
    .nullable(),
  details: listingDetailsSchema,
};

/** The settings, each checked alone; the rules across them are accommodationIssues. */
export const accommodationFieldsSchema = z.object(accommodationFields);

export interface AccommodationConfig {
  guestsPerRoom: number;
  adultsIncluded: number;
  checkInMinute: number;
  checkOutMinute: number;
  depositPercent: number | null;
  refundDays: number | null;
}

export interface AccommodationIssue {
  path: keyof AccommodationConfig;
  message: string;
}

/** The rules across the settings (service_accommodation_check checks the same). */
export function accommodationIssues(c: AccommodationConfig): AccommodationIssue[] {
  const issues: AccommodationIssue[] = [];
  if (c.adultsIncluded > c.guestsPerRoom) {
    issues.push({ path: 'guestsPerRoom', message: 'Use at least the adults included.' });
  }
  if (c.checkOutMinute > c.checkInMinute) {
    issues.push({ path: 'checkOutMinute', message: 'Check out no later than check-in.' });
  }
  if (c.depositPercent !== null && c.refundDays === null) {
    issues.push({ path: 'refundDays', message: 'Enter how many days before check-in.' });
  }
  return issues;
}

/** POST /api/v1/organizations/:organizationId/services/accommodation */
export const createAccommodationRequestSchema = z
  .object({
    ...accommodationFields,
    description: accommodationFields.description.default(''),
    extraAdultFee: accommodationFields.extraAdultFee.default(0),
    minNights: accommodationFields.minNights.default(1),
    depositPercent: accommodationFields.depositPercent.default(null),
    refundDays: accommodationFields.refundDays.default(null),
    details: accommodationFields.details.default(EMPTY_LISTING_DETAILS),
  })
  .superRefine((value, ctx) => {
    for (const issue of accommodationIssues(value)) {
      ctx.addIssue({ code: 'custom', path: [issue.path], message: issue.message });
    }
  });
export type CreateAccommodationRequest = z.input<typeof createAccommodationRequestSchema>;

/**
 * PATCH .../services/:serviceId/accommodation: only the fields given change; `details` is
 * replaced whole. The API checks accommodationIssues with the changes applied.
 */
export const updateAccommodationRequestSchema = z
  .object(accommodationFields)
  .partial()
  .refine((value) => Object.keys(value).length > 0, 'Change at least one field.');
export type UpdateAccommodationRequest = z.input<typeof updateAccommodationRequestSchema>;

/** POST .../services/:serviceId/house-rooms: a room type becomes part of the house (decision 14). */
export const addHouseRoomRequestSchema = z.object({
  roomServiceId: z.uuid('Pick a room.'),
});
export type AddHouseRoomRequest = z.input<typeof addHouseRoomRequestSchema>;

/** How many nights a season has, its first and last included. */
export function seasonNights(season: { firstNight: string; lastNight: string }): number {
  return (
    Math.round((Date.parse(season.lastNight) - Date.parse(season.firstNight)) / 86_400_000) + 1
  );
}

/** POST .../services/:serviceId/seasons, and PUT .../seasons/:seasonId with the whole season. */
export const seasonRequestSchema = z
  .object({
    name: oneLineText(SEASON_NAME_MAX_LENGTH).min(1, 'Enter a name.'),
    firstNight: localDateSchema,
    lastNight: localDateSchema,
    nightlyPrice: moneySchema,
  })
  .superRefine((season, ctx) => {
    const nights = seasonNights(season);
    if (nights < 1) {
      ctx.addIssue({
        code: 'custom',
        path: ['lastNight'],
        message: 'The last night is on or after the first.',
      });
    } else if (nights > SEASON_NIGHTS_MAX) {
      ctx.addIssue({
        code: 'custom',
        path: ['lastNight'],
        message: `Use at most ${SEASON_NIGHTS_MAX} nights.`,
      });
    }
  });
export type SeasonRequest = z.input<typeof seasonRequestSchema>;
