import { z } from 'zod';
import { ROOMS_MAX } from './accommodation';
import {
  bookingNotesSchema,
  guestEmailSchema,
  guestNameSchema,
  guestPhoneSchema,
  overrideReasonSchema,
  RENTAL_BOOKING_GUESTS_MAX,
  sourceNoteSchema,
  staffBookingSourceSchema,
} from './bookings';
import { localDateSchema } from './departures';
import { rentalOutageSchema } from './rentals';
import { oneLineText, serviceIdSchema, BOOKING_AMOUNT_MAX_MINOR } from './services';
import { RENTAL_OUTAGE_NOTE_MAX_LENGTH, type CreateRentalOutageRequest } from './rental-outages';

// Stays (ADR-0022): booking an accommodation's rooms by the night. Dates are local to the
// organization: a stay's nights run from the check-in up to, not including, the check-out.

/** The longest stay staff book: a limit on size, not a business rule. */
export const STAY_NIGHTS_MAX = 365;
/** Who counts as a child, for staff and guests (assumed answer 3): a child never pays. */
export const CHILD_AGE_FROM = 2;
export const ADULT_AGE_FROM = 12;

/** The nights between two dates; 0 or less when the check-out is not after the check-in. */
export function nightsBetween(checkIn: string, checkOut: string): number {
  return Math.round((Date.parse(checkOut) - Date.parse(checkIn)) / 86_400_000);
}

export function checkNights(
  value: { checkIn: string; checkOut: string },
  ctx: z.RefinementCtx,
): void {
  const nights = nightsBetween(value.checkIn, value.checkOut);
  if (nights < 1 || nights > STAY_NIGHTS_MAX) {
    ctx.addIssue({
      code: 'custom',
      path: ['checkOut'],
      message:
        nights < 1 ? 'Check-out is after check-in.' : `Use at most ${STAY_NIGHTS_MAX} nights.`,
    });
  }
}

/** GET .../services/:serviceId/stay-availability?checkIn=&checkOut= (board StayNewBooking). */
export const stayAvailabilityQuerySchema = z
  .object({ checkIn: localDateSchema, checkOut: localDateSchema })
  .superRefine(checkNights);
export type StayAvailabilityQuery = z.input<typeof stayAvailabilityQuerySchema>;

export const stayAvailabilitySchema = z.object({
  /** The rooms it has now. */
  roomCount: z.int(),
  /** Rooms free for the whole stay: the most one booking can take. */
  free: z.int(),
  /** Each night by the date it starts on. A closed night takes no new stay (decision 8). */
  nights: z.array(z.object({ night: localDateSchema, free: z.int(), closed: z.boolean() })),
});
export type StayAvailability = z.infer<typeof stayAvailabilitySchema>;
export const stayAvailabilityResponseSchema = z.object({ availability: stayAvailabilitySchema });
export type StayAvailabilityResponse = z.infer<typeof stayAvailabilityResponseSchema>;

/** A listing's night by the date it starts on, in Week and Month (board StayBookingsWeek). */
export const stayNightSchema = z.object({
  night: localDateSchema,
  /** Rooms free, without those booked or out of use. */
  free: z.int(),
  booked: z.int(),
  outOfUse: z.int(),
  /** Closed to new stays (decision 8). */
  closed: z.boolean(),
  /** A season sets the price of this night. */
  season: z.boolean(),
});
export type StayNight = z.infer<typeof stayNightSchema>;

/**
 * GET .../bookings/stay-nights?from=&to=[&serviceId=]: each accommodation's nights, with the query
 * of rental-days (boards StayBookingsWeek and StayBookingsMonth).
 */
export const stayNightsSchema = z.object({
  serviceId: serviceIdSchema,
  name: z.string(),
  /** The rooms it has now. */
  roomCount: z.int(),
  guestsPerRoom: z.int(),
  /** The entire house these rooms are part of (decision 14), whose bookings hold them too. */
  houseId: serviceIdSchema.nullable(),
  /**
   * An entire house also rented by the room: one place, free on a night when all its rooms are.
   * Its rooms are listed on their own, so it adds none to a count of rooms.
   */
  isHouse: z.boolean(),
  nights: z.array(stayNightSchema),
  /** Its rooms out of use for a night in the range or the one before it, by when they went out. */
  outages: z.array(rentalOutageSchema),
});
export type StayNights = z.infer<typeof stayNightsSchema>;
export const stayNightsResponseSchema = z.object({ accommodation: z.array(stayNightsSchema) });
export type StayNightsResponse = z.infer<typeof stayNightsResponseSchema>;

/** Who is staying, on a staff or guest booking. */
export const stayPartyFields = {
  adults: z
    .int('Enter a whole number.')
    .min(1, 'Add at least one adult.')
    .max(RENTAL_BOOKING_GUESTS_MAX, `Use at most ${RENTAL_BOOKING_GUESTS_MAX} guests.`),
  /** Without infants, who are not counted (decision 7). */
  children: z
    .int('Enter a whole number.')
    .min(0, 'Use zero or more.')
    .max(RENTAL_BOOKING_GUESTS_MAX, `Use at most ${RENTAL_BOOKING_GUESTS_MAX} guests.`)
    .default(0),
};
export function checkStayParty(
  value: { adults: number; children: number },
  ctx: z.RefinementCtx,
): void {
  if (value.adults + value.children > RENTAL_BOOKING_GUESTS_MAX) {
    ctx.addIssue({
      code: 'custom',
      path: ['adults'],
      message: `Use at most ${RENTAL_BOOKING_GUESTS_MAX} guests.`,
    });
  }
}

/**
 * POST /api/v1/organizations/:organizationId/bookings/stays: a staff booking of an
 * accommodation's rooms. Confirmed when saved, with no deposit, as a staff tour booking.
 */
export const createStayBookingRequestSchema = z
  .object({
    /** As for a tour booking: the same key returns the booking already made. */
    idempotencyKey: z.uuid('Send a new UUID as the idempotency key.'),
    serviceId: serviceIdSchema,
    checkIn: localDateSchema,
    checkOut: localDateSchema,
    rooms: z
      .int('Enter a whole number.')
      .min(1, 'Book at least 1.')
      .max(ROOMS_MAX, `Use at most ${ROOMS_MAX}.`),
    ...stayPartyFields,
    source: staffBookingSourceSchema,
    sourceNote: sourceNoteSchema.default(''),
    guest: z.object({
      name: guestNameSchema,
      phone: guestPhoneSchema,
      email: guestEmailSchema.optional(),
    }),
    notes: bookingNotesSchema.default(''),
    priceOverride: z
      .object({
        amount: z
          .int('Enter a whole number of centavos.')
          .min(0, 'Use zero or more.')
          .max(BOOKING_AMOUNT_MAX_MINOR, 'This amount is too large.'),
        reason: overrideReasonSchema,
      })
      .optional(),
  })
  .superRefine(checkNights)
  .superRefine(checkStayParty);
export type CreateStayBookingRequest = z.input<typeof createStayBookingRequestSchema>;

const whole = (message: string) =>
  z
    .string()
    .regex(/^\d{1,3}$/, message)
    .transform(Number);

/** The staff New booking steps for a room; its output is the body of POST .../bookings/stays. */
export const stayBookingFormSchema = z
  .object({
    idempotencyKey: z.uuid(),
    serviceId: z.string().min(1, 'Pick a room.'),
    checkIn: z.string().min(1, 'Pick the check-in date.'),
    checkOut: z.string().min(1, 'Pick the check-out date.'),
    rooms: whole('Enter how many rooms.'),
    adults: whole('Enter how many adults.'),
    children: whole('Enter how many children.'),
    source: z.string().min(1, 'Pick where the booking came from.').pipe(staffBookingSourceSchema),
    sourceNote: sourceNoteSchema,
    guestName: guestNameSchema,
    guestPhone: guestPhoneSchema,
    guestEmail: z
      .string()
      .trim()
      .refine(
        (value) => value === '' || guestEmailSchema.safeParse(value).success,
        'Enter a valid email address.',
      ),
    notes: bookingNotesSchema,
  })
  .transform(({ guestName, guestPhone, guestEmail, ...rest }): CreateStayBookingRequest => {
    const email = guestEmail.toLowerCase();
    return {
      ...rest,
      guest: { name: guestName, phone: guestPhone, ...(email === '' ? {} : { email }) },
    };
  })
  .pipe(createStayBookingRequestSchema);
export type StayBookingFormValues = z.input<typeof stayBookingFormSchema>;
export type StayBookingFormOutput = z.output<typeof stayBookingFormSchema>;

export function emptyStayBookingForm(
  idempotencyKey: string,
  serviceId = '',
): StayBookingFormValues {
  return {
    idempotencyKey,
    serviceId,
    checkIn: '',
    checkOut: '',
    rooms: '1',
    adults: '1',
    children: '0',
    source: '',
    sourceNote: '',
    guestName: '',
    guestPhone: '',
    guestEmail: '',
    notes: '',
  };
}

/**
 * "Take rooms out of use" for a listing with `roomCount` rooms (board StayBlock): whole nights,
 * from the first to the last. Its output is the body of POST .../outages without the key.
 */
export function roomOutageFormSchema(roomCount: number) {
  return z
    .object({
      count: whole('Enter a whole number.').pipe(
        z.int().min(1, 'Take out at least 1.').max(roomCount, `You have ${roomCount}.`),
      ),
      firstNight: z.string().min(1, 'Pick the first night.').pipe(localDateSchema),
      lastNight: z.string().min(1, 'Pick the last night.').pipe(localDateSchema),
      note: oneLineText(RENTAL_OUTAGE_NOTE_MAX_LENGTH),
    })
    .refine((v) => v.lastNight >= v.firstNight, {
      path: ['lastNight'],
      message: 'The last night is on or after the first.',
    })
    .transform((v): Omit<CreateRentalOutageRequest, 'idempotencyKey'> => ({
      count: v.count,
      startDate: v.firstNight,
      lastDate: v.lastNight,
      note: v.note,
    }));
}
export type RoomOutageFormValues = z.input<ReturnType<typeof roomOutageFormSchema>>;
export type RoomOutageFormOutput = z.output<ReturnType<typeof roomOutageFormSchema>>;
