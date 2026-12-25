import { z } from 'zod';
import { bookingIdSchema, bookingStatusSchema } from './bookings';
import { localDateSchema, localTimeSchema } from './departures';
import { errorResponseSchema } from './errors';
import { RENTAL_ITEMS_MAX, rentalOutageSchema } from './rentals';
import { oneLineText } from './services';

// A rental's items out of use, such as for a repair (ADR-0021 decisions 13-19): counted, not
// named, for whole days in the organization's timezone, or from now, or until further notice.

export const RENTAL_OUTAGE_NOTE_MAX_LENGTH = 200;
/** The most bookings in the way that a refusal lists; `bookingCount` has them all. */
export const RENTAL_OUTAGE_CLASH_BOOKINGS_MAX = 20;

/** POST .../services/:serviceId/outages */
export const createRentalOutageRequestSchema = z
  .object({
    /** Made by the client, so a request sent twice takes the items out once. */
    idempotencyKey: z.uuid(),
    count: z
      .int('Enter a whole number.')
      .min(1, 'Take out at least 1.')
      .max(RENTAL_ITEMS_MAX, `Take out at most ${RENTAL_ITEMS_MAX}.`),
    /** From the start of this day; null: from now. */
    startDate: localDateSchema.nullable(),
    /** Out until the end of this day; null: until further notice. */
    lastDate: localDateSchema.nullable(),
    /** Why, for the team, such as "Flat tyre". Never shown to guests. */
    note: oneLineText(RENTAL_OUTAGE_NOTE_MAX_LENGTH).default(''),
  })
  .refine(({ startDate, lastDate }) => !startDate || !lastDate || lastDate >= startDate, {
    path: ['lastDate'],
    message: 'End on or after the first day out.',
  });
export type CreateRentalOutageRequest = z.input<typeof createRentalOutageRequestSchema>;

/** GET .../services/:serviceId/outages: out now and planned, soonest first. */
export const rentalOutagesResponseSchema = z.object({ outages: z.array(rentalOutageSchema) });
export type RentalOutagesResponse = z.infer<typeof rentalOutagesResponseSchema>;

export const rentalOutageResponseSchema = z.object({ outage: rentalOutageSchema });
export type RentalOutageResponse = z.infer<typeof rentalOutageResponseSchema>;

/** Why items can't go out: too few are free at some moment (board OutOfUseClash). */
export const rentalOutageClashSchema = z.object({
  /** The first moment too few are free, and how many are free then. */
  localDate: localDateSchema,
  localTime: localTimeSchema,
  free: z.int(),
  /** The most that could go out for the whole time asked for. */
  most: z.int(),
  /** The latest last day out that would work for as many; null when none would. */
  lastDate: localDateSchema.nullable(),
  /** The bookings in the way, by pick-up, at most RENTAL_OUTAGE_CLASH_BOOKINGS_MAX. */
  bookings: z.array(
    z.object({
      id: bookingIdSchema,
      guestName: z.string(),
      status: bookingStatusSchema,
      count: z.int(),
      localDate: localDateSchema,
      localTime: localTimeSchema,
      returnDate: localDateSchema,
      returnTime: localTimeSchema,
    }),
  ),
  bookingCount: z.int(),
});
export type RentalOutageClash = z.infer<typeof rentalOutageClashSchema>;

/** The 409 answer of POST .../outages when bookings are in the way. Nothing was changed. */
export const rentalOutageClashResponseSchema = errorResponseSchema.extend({
  clash: rentalOutageClashSchema,
});
export type RentalOutageClashResponse = z.infer<typeof rentalOutageClashResponseSchema>;

/** The "Take out of use" dialog of a rental with `itemCount` items (board OutOfUseTake). */
export function rentalOutageFormSchema(itemCount: number) {
  return z
    .object({
      count: z
        .string()
        .trim()
        .regex(/^\d{1,3}$/, 'Enter a whole number.')
        .transform(Number)
        .pipe(z.int().min(1, 'Take out at least 1.').max(itemCount, `You have ${itemCount}.`)),
      /** Now, or from the start of `startDate`. */
      from: z.enum(['NOW', 'DAY']),
      startDate: z.string(),
      /** Until the end of `lastDate`, or until further notice. */
      until: z.enum(['DAY', 'NOTICE']),
      lastDate: z.string(),
      note: oneLineText(RENTAL_OUTAGE_NOTE_MAX_LENGTH),
    })
    .superRefine((v, ctx) => {
      const day = (path: 'startDate' | 'lastDate') => {
        const valid = localDateSchema.safeParse(v[path]).success;
        if (!valid) ctx.addIssue({ code: 'custom', path: [path], message: 'Pick a day.' });
        return valid;
      };
      const started = v.from === 'NOW' || day('startDate');
      const ended = v.until === 'NOTICE' || day('lastDate');
      if (started && ended && v.from === 'DAY' && v.until === 'DAY' && v.lastDate < v.startDate) {
        ctx.addIssue({
          code: 'custom',
          path: ['lastDate'],
          message: 'End on or after the first day out.',
        });
      }
    })
    .transform((v): Omit<CreateRentalOutageRequest, 'idempotencyKey'> => ({
      count: v.count,
      startDate: v.from === 'NOW' ? null : v.startDate,
      lastDate: v.until === 'NOTICE' ? null : v.lastDate,
      note: v.note,
    }));
}
export type RentalOutageFormValues = z.input<ReturnType<typeof rentalOutageFormSchema>>;
export type RentalOutageFormOutput = z.output<ReturnType<typeof rentalOutageFormSchema>>;
