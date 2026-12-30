import { z } from 'zod';
import {
  DEPARTURE_RANGE_MAX_DAYS,
  checkOneDeparture,
  daysInRange,
  departureIdSchema,
  departureStartSchema,
  localDateSchema,
  localTimeSchema,
} from './departures';
import { bookingPaymentSummarySchema, paymentSchema } from './payments';
import {
  BOOKING_AMOUNT_MAX_MINOR,
  CAPACITY_MAX,
  feeCollectionSchema,
  multiLineText,
  oneLineText,
  serviceIdSchema,
  serviceKindSchema,
} from './services';
import { RENTAL_ITEMS_MAX, rentalOutageSchema } from './rentals';

// Bookings (ADR-0004, booking slice 1). Staff enter them in this slice; guests book in slice 2.
// Amounts are whole minor units of the organization's currency. The database checks the same
// limits.

/** Most bookings one list response returns; `truncated` says when there were more. */
export const BOOKINGS_LIST_MAX = 1000;
export const GUEST_NAME_MAX_LENGTH = 100;
export const GUEST_PHONE_MAX_LENGTH = 30;
export const GUEST_EMAIL_MAX_LENGTH = 254;
export const SOURCE_NOTE_MAX_LENGTH = 120;
export const BOOKING_NOTES_MAX_LENGTH = 1000;
export const BOOKING_REASON_MAX_LENGTH = 200;
/** A transfer booking's pick-up or drop-off place (ADR-0020 decision 6). */
export const BOOKING_PLACE_MAX_LENGTH = 200;

export const bookingIdSchema = z.uuid();

/**
 * SAD §5.1. PENDING (guest bookings awaiting payment or approval) and EXPIRED arrive with guest
 * booking; staff bookings are CONFIRMED when saved. Every status but CANCELLED and EXPIRED keeps
 * its seats.
 */
export const bookingStatusSchema = z.enum([
  'PENDING',
  'CONFIRMED',
  'CANCELLED',
  'COMPLETED',
  'NO_SHOW',
  'EXPIRED',
]);
export type BookingStatus = z.infer<typeof bookingStatusSchema>;

/** Where a staff-entered booking came from (ADR-0004). */
export const staffBookingSourceSchema = z.enum([
  'WALK_IN',
  'MESSENGER',
  'PHONE',
  'HOTEL',
  'AGENT',
  'OTHER',
]);
export type StaffBookingSource = z.infer<typeof staffBookingSourceSchema>;

/** Where any booking came from: a staff source, or ONLINE for the public page (slice 2). */
export const bookingSourceSchema = z.enum([...staffBookingSourceSchema.options, 'ONLINE']);
export type BookingSource = z.infer<typeof bookingSourceSchema>;

const oneLine = oneLineText;

const PHONE = /^\+?\d[\d ()-]*$/;

export const guestPhoneSchema = z
  .string()
  .trim()
  .min(1, 'Enter a phone number.')
  .max(GUEST_PHONE_MAX_LENGTH, `Use at most ${GUEST_PHONE_MAX_LENGTH} characters.`)
  .regex(PHONE, 'Use digits, spaces, +, ( ) and - only.')
  .refine((value) => {
    const digits = value.replace(/\D/g, '').length;
    return digits >= 7 && digits <= 15;
  }, 'Use 7 to 15 digits.');

export const guestNameSchema = oneLine(GUEST_NAME_MAX_LENGTH).min(1, "Enter the guest's name.");
export const guestEmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(GUEST_EMAIL_MAX_LENGTH, `Use at most ${GUEST_EMAIL_MAX_LENGTH} characters.`)
  .pipe(z.email('Enter a valid email address.'));
export const sourceNoteSchema = oneLine(SOURCE_NOTE_MAX_LENGTH);
export const bookingNotesSchema = multiLineText(BOOKING_NOTES_MAX_LENGTH);
/**
 * Where a transfer's guests are picked up, or dropped off (ADR-0020): a hotel or an address, one
 * line. The API requires a pick-up for a transfer and refuses both for a tour.
 */
export const pickupPlaceSchema = oneLine(BOOKING_PLACE_MAX_LENGTH).min(
  1,
  'Enter where to be picked up.',
);
export const dropoffPlaceSchema = oneLine(BOOKING_PLACE_MAX_LENGTH).min(
  1,
  'Enter where to be dropped off, or leave it out.',
);
export const overrideReasonSchema = oneLine(BOOKING_REASON_MAX_LENGTH).min(
  1,
  'Give a reason for the price.',
);
export const cancelReasonSchema = oneLine(BOOKING_REASON_MAX_LENGTH).min(
  1,
  'Give a reason for cancelling.',
);

const partyCount = z
  .int('Enter a whole number.')
  .min(0, 'Use zero or more.')
  .max(CAPACITY_MAX, `Use at most ${CAPACITY_MAX}.`);

/** POST /api/v1/organizations/:organizationId/bookings: a staff-entered booking. */
export const createBookingRequestSchema = z
  .object({
    /**
     * A new UUID for each booking the client means to make, reused when it retries: the same key
     * returns the booking already made instead of booking the seats twice.
     */
    idempotencyKey: z.uuid('Send a new UUID as the idempotency key.'),
    /** A departure there is, or `start`: a tour's start on an open date (ADR-0015). */
    departureId: departureIdSchema.optional(),
    start: departureStartSchema.optional(),
    adults: partyCount.min(1, 'Add at least one adult.'),
    children: partyCount.default(0),
    infants: partyCount.default(0),
    /** Takes every seat of the departure, at the service's private price. */
    isPrivate: z.boolean().default(false),
    source: staffBookingSourceSchema,
    /** For example the hotel's or agent's name. */
    sourceNote: sourceNoteSchema.default(''),
    guest: z.object({
      name: guestNameSchema,
      phone: guestPhoneSchema,
      email: guestEmailSchema.optional(),
    }),
    notes: bookingNotesSchema.default(''),
    /** A transfer's pick-up place, required for a transfer; its drop-off is optional (ADR-0020). */
    pickupPlace: pickupPlaceSchema.optional(),
    dropoffPlace: dropoffPlaceSchema.optional(),
    /**
     * A different price, for example an agent's net rate (ADR-0004 rule 1). It replaces the
     * price; fees paid on the day are still added on top (owner decision, 2026-12-06).
     */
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
  .superRefine((value, ctx) => {
    checkOneDeparture(value, ctx);
    if (value.adults + value.children + value.infants > CAPACITY_MAX) {
      ctx.addIssue({
        code: 'custom',
        path: ['adults'],
        message: `Use at most ${CAPACITY_MAX} people.`,
      });
    }
  });
export type CreateBookingRequest = z.input<typeof createBookingRequestSchema>;

/** The longest rental one booking takes: a day of hours, or this many days (ADR-0021). */
export const RENTAL_BOOKING_HOURS_MAX = 24;
export const RENTAL_BOOKING_DAYS_MAX = 30;
/** The most guests on one rental booking: what the database takes (bookings' checks). */
export const RENTAL_BOOKING_GUESTS_MAX = 500;

/** Hours or days: how a rental booking is priced (ADR-0021 decision 7). */
export const rentalPeriodUnitSchema = z.enum(['HOUR', 'DAY']);
export type RentalPeriodUnit = z.infer<typeof rentalPeriodUnitSchema>;

/** What a rental booking asks for: items, from a pick-up, for some hours or days. */
const rentalPeriodFields = {
  serviceId: serviceIdSchema,
  /** The pick-up's local date and time, on the hour or the half hour. */
  date: localDateSchema,
  startTime: localTimeSchema,
  unit: rentalPeriodUnitSchema,
  /** Hours or days. */
  length: z
    .int('Enter a whole number.')
    .min(1, 'Use at least 1.')
    .max(RENTAL_BOOKING_DAYS_MAX, `Use at most ${RENTAL_BOOKING_DAYS_MAX}.`),
};

export function checkRentalLength(
  value: { unit: RentalPeriodUnit; length: number },
  ctx: z.RefinementCtx,
): void {
  if (value.unit === 'HOUR' && value.length > RENTAL_BOOKING_HOURS_MAX) {
    ctx.addIssue({
      code: 'custom',
      path: ['length'],
      message: `Use at most ${RENTAL_BOOKING_HOURS_MAX} hours.`,
    });
  }
}

/**
 * GET .../services/:serviceId/rental-availability?date=&startTime=&unit=&length=: how many of a
 * rental's items are free for a period (RentalNewBooking board).
 */
export const rentalAvailabilityQuerySchema = z
  .object({
    date: localDateSchema,
    startTime: localTimeSchema,
    unit: rentalPeriodUnitSchema,
    length: z
      .string()
      .regex(/^\d{1,3}$/, 'Use a whole number.')
      .transform(Number)
      .pipe(rentalPeriodFields.length),
  })
  .superRefine(checkRentalLength);
export type RentalAvailabilityQuery = z.input<typeof rentalAvailabilityQuerySchema>;

export const rentalAvailabilitySchema = z.object({
  /** The pick-up and return, as UTC instants and local dates and times. */
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
  returnDate: localDateSchema,
  returnTime: localTimeSchema,
  /** The items the rental has now. */
  itemCount: z.int(),
  /** Items free for the whole period: the most one booking can take. */
  free: z.int(),
  /** Each local day the period touches, with the items free for that day's part of it. */
  days: z.array(z.object({ date: localDateSchema, free: z.int() })),
});
export type RentalAvailability = z.infer<typeof rentalAvailabilitySchema>;
export const rentalAvailabilityResponseSchema = z.object({
  availability: rentalAvailabilitySchema,
});
export type RentalAvailabilityResponse = z.infer<typeof rentalAvailabilityResponseSchema>;

/**
 * GET .../bookings/rental-days?from=&to=[&serviceId=]: each rental's items day by day, for the
 * Bookings views (ADR-0021 task 8; boards RentalBookingsWeek and RentalBookingsMonth).
 */
export const rentalDaysQuerySchema = z
  .object({
    from: localDateSchema,
    to: localDateSchema,
    serviceId: serviceIdSchema.optional(),
  })
  .superRefine(({ from, to }, ctx) => {
    const days = daysInRange(from, to);
    if (days < 1) {
      ctx.addIssue({ code: 'custom', path: ['to'], message: 'End on or after the start date.' });
    } else if (days > DEPARTURE_RANGE_MAX_DAYS) {
      ctx.addIssue({
        code: 'custom',
        path: ['to'],
        message: `Use at most ${DEPARTURE_RANGE_MAX_DAYS} days.`,
      });
    }
  });
export type RentalDaysQuery = z.input<typeof rentalDaysQuerySchema>;

export const rentalDaySchema = z.object({
  date: localDateSchema,
  /** The fewest items free at any moment that day (the busiest moment). */
  free: z.int(),
  /** Items out with a booking at some point that day. */
  out: z.int(),
  /** The most items out of use at once that day (ADR-0021 decision 19). */
  outOfUse: z.int(),
  /** Closed for pick-ups that day (closed dates). */
  closed: z.boolean(),
});
export type RentalDay = z.infer<typeof rentalDaySchema>;

export const rentalDaysSchema = z.object({
  serviceId: serviceIdSchema,
  name: z.string(),
  /** The items it has now. */
  itemCount: z.int(),
  guestsPerUnit: z.int(),
  hourlyPrice: z.int().nullable(),
  dailyPrice: z.int().nullable(),
  days: z.array(rentalDaySchema),
  /** Its items out of use at some point in the range, by when they went out. */
  outages: z.array(rentalOutageSchema),
});
export type RentalDays = z.infer<typeof rentalDaysSchema>;
export const rentalDaysResponseSchema = z.object({ rentals: z.array(rentalDaysSchema) });
export type RentalDaysResponse = z.infer<typeof rentalDaysResponseSchema>;

/**
 * POST /api/v1/organizations/:organizationId/bookings/rentals: a staff booking of a rental's
 * items for a period (ADR-0021 decisions 6 to 8). Confirmed when saved, with no deposit, as a
 * staff tour booking.
 */
export const createRentalBookingRequestSchema = z
  .object({
    /** As for a tour booking: the same key returns the booking already made. */
    idempotencyKey: z.uuid('Send a new UUID as the idempotency key.'),
    ...rentalPeriodFields,
    /** Items booked. */
    count: z
      .int('Enter a whole number.')
      .min(1, 'Book at least 1.')
      .max(RENTAL_ITEMS_MAX, `Use at most ${RENTAL_ITEMS_MAX}.`),
    /** Everyone in the party (decision 8). */
    guests: z
      .int('Enter a whole number.')
      .min(1, 'Add at least one guest.')
      .max(RENTAL_BOOKING_GUESTS_MAX, `Use at most ${RENTAL_BOOKING_GUESTS_MAX} guests.`),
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
  .superRefine(checkRentalLength);
export type CreateRentalBookingRequest = z.input<typeof createRentalBookingRequestSchema>;

/** The part of a rental booking request guests and staff share: what, when, how many, for whom. */
export const rentalBookingFields = {
  idempotencyKey: createRentalBookingRequestSchema.shape.idempotencyKey,
  ...rentalPeriodFields,
  count: createRentalBookingRequestSchema.shape.count,
  guests: createRentalBookingRequestSchema.shape.guests,
};

export const bookingPriceLineSchema = z.object({
  /**
   * RENTAL: items × hours or days × the rate (ADR-0021). NIGHT: one night of a stay, for each
   * room, and EXTRA_ADULT: adults above those included × nights (ADR-0022).
   */
  kind: z.enum(['ADULT', 'CHILD', 'INFANT', 'PRIVATE', 'FEE', 'RENTAL', 'NIGHT', 'EXTRA_ADULT']),
  label: z.string(),
  quantity: z.int(),
  unitAmount: z.int(),
  amount: z.int(),
  /** Fees only. */
  collection: feeCollectionSchema.optional(),
  /** Nights only: the date the night starts on. */
  night: z.iso.date().optional(),
  /** Nights only: the season that set the price, for staff. Never sent to guests. */
  season: z.string().optional(),
});
export type BookingPriceLine = z.infer<typeof bookingPriceLineSchema>;

/** The price a booking was sold at, kept so later price changes do not rewrite it. */
export const bookingPriceSchema = z.object({
  /** The service's name when booked. */
  serviceName: z.string(),
  lines: z.array(bookingPriceLineSchema),
  /** The price from the service's prices: per person, or the private price. */
  listPriceAmount: z.int(),
  /** What the booking charges: the list price, or the override. */
  priceAmount: z.int(),
  /** Fees already inside the price, for information. */
  includedFeesAmount: z.int(),
  /** Fees collected on the day, added to the price. */
  payOnDayAmount: z.int(),
  /** priceAmount + payOnDayAmount. */
  totalAmount: z.int(),
  /** Set when staff changed the price. */
  overrideReason: z.string().nullable(),
});
export type BookingPrice = z.infer<typeof bookingPriceSchema>;

const personRefSchema = z.object({ id: z.string(), name: z.string() }).nullable();

export const bookingSchema = z.object({
  id: bookingIdSchema,
  /** Short code to quote on the phone or at the pier. */
  reference: z.string(),
  status: bookingStatusSchema,
  holdExpiresAt: z.iso.datetime().nullable(),
  /** The departure or trip booked; null for a rental booking or a stay (ADR-0021, ADR-0022). */
  departure: z
    .object({
      id: departureIdSchema,
      serviceId: serviceIdSchema,
      serviceName: z.string(),
      startsAt: z.iso.datetime(),
      localDate: localDateSchema,
      localTime: localTimeSchema,
      /** The departure's period, such as Morning (ADR-0014); null when scheduled by time. */
      periodName: z.string().nullable(),
      /** Tour or transfer (Services by type). */
      serviceKind: serviceKindSchema,
      // The service's route, for a transfer (ADR-0020); null for a tour.
      routeFrom: z.string().nullable(),
      routeTo: z.string().nullable(),
    })
    .nullable(),
  /** A rental booking's items and period (ADR-0021); null on any other booking. */
  rental: z
    .object({
      serviceId: serviceIdSchema,
      serviceName: z.string(),
      /** Pick-up and return, as UTC instants and in the organization's timezone. */
      startsAt: z.iso.datetime(),
      endsAt: z.iso.datetime(),
      localDate: localDateSchema,
      localTime: localTimeSchema,
      returnDate: localDateSchema,
      returnTime: localTimeSchema,
      unit: rentalPeriodUnitSchema,
      /** Hours or days. */
      length: z.int(),
      /** Items booked. */
      count: z.int(),
      /** The rental's pick-up place and what it holds at pick-up, as they are now. */
      place: z.string(),
      heldAtPickup: z.string().nullable(),
    })
    .nullable(),
  /** An accommodation booking's rooms and nights (ADR-0022); null on any other booking. */
  stay: z
    .object({
      serviceId: serviceIdSchema,
      serviceName: z.string(),
      /** Local dates: the first night, and the day the guests leave. */
      checkIn: localDateSchema,
      checkOut: localDateSchema,
      nights: z.int(),
      /** Rooms booked. */
      rooms: z.int(),
      /** From and by, in minutes after midnight, as they were when booked. */
      checkInMinute: z.int(),
      checkOutMinute: z.int(),
      /** A deposit is returned in full up to this many days before check-in; null: no deposit. */
      refundDays: z.int().nullable(),
      /** The address, as it is now. */
      place: z.string(),
    })
    .nullable(),
  /** Everyone in the party; a rental booking counts its guests here (decision 8). */
  adults: z.int(),
  children: z.int(),
  infants: z.int(),
  isPrivate: z.boolean(),
  /** People aboard, or every seat for a private booking. */
  seatsHeld: z.int(),
  source: bookingSourceSchema,
  sourceNote: z.string(),
  guest: z.object({ name: z.string(), phone: z.string(), email: z.string().nullable() }),
  notes: z.string(),
  /** A transfer booking's pick-up and drop-off (ADR-0020); null on a tour booking. */
  pickupPlace: z.string().nullable(),
  dropoffPlace: z.string().nullable(),
  currency: z.string(),
  price: bookingPriceSchema,
  /** What the guest pays online when booking (ADR-0005); null when nothing is paid online. */
  depositAmount: z.int().nullable(),
  /** Calculated from the booking's payments; kept apart from its status (SAD §12.2). */
  payment: bookingPaymentSummarySchema,
  /**
   * A guest's request for an on-request service (ADR-0004 decision 3); null for other bookings.
   * While it waits for approval the booking is PENDING and `holdExpiresAt` is the reply deadline.
   */
  request: z
    .object({
      approvedAt: z.iso.datetime().nullable(),
      approvedBy: personRefSchema,
    })
    .nullable(),
  createdAt: z.iso.datetime(),
  createdBy: personRefSchema,
});
export type Booking = z.infer<typeof bookingSchema>;

export const bookingStatusChangeSchema = z.object({
  fromStatus: bookingStatusSchema.nullable(),
  toStatus: bookingStatusSchema,
  reason: z.string().nullable(),
  changedBy: personRefSchema,
  at: z.iso.datetime(),
});
export type BookingStatusChange = z.infer<typeof bookingStatusChangeSchema>;

export const bookingDetailSchema = bookingSchema.extend({
  history: z.array(bookingStatusChangeSchema),
  /** Payments and refunds, voided ones included, oldest first. */
  payments: z.array(paymentSchema),
});
export type BookingDetail = z.infer<typeof bookingDetailSchema>;

export const bookingResponseSchema = z.object({ booking: bookingDetailSchema });
export type BookingResponse = z.infer<typeof bookingResponseSchema>;

/** Bookings on one page of the paged list. */
export const BOOKINGS_PAGE_SIZE_DEFAULT = 25;
export const BOOKINGS_PAGE_SIZE_MAX = 100;
export const BOOKING_SEARCH_MAX_LENGTH = 100;

const queryInt = (min: number, max: number) =>
  z
    .string()
    .regex(/^\d{1,6}$/, 'Use a whole number.')
    .transform(Number)
    .pipe(z.int().min(min).max(max));

/**
 * GET .../bookings?from=&to=[&serviceId=][&kind=][&departureId=][&status=][&q=][&page=][&pageSize=]:
 * bookings whose departure starts on the local dates `from` to `to`, both included, and rental
 * bookings out at some point in them (ADR-0021 task 8), all by start. `kind` keeps the bookings of
 * one type (Services by type). `status` is one
 * status or several, comma-separated. `q` finds a guest's name, phone or email, or a reference.
 * With `page`, one page of `pageSize` bookings comes back with `total`; without it, the first
 * BOOKINGS_LIST_MAX.
 */
export const listBookingsQuerySchema = z
  .object({
    from: localDateSchema,
    to: localDateSchema,
    serviceId: serviceIdSchema.optional(),
    kind: serviceKindSchema.optional(),
    departureId: departureIdSchema.optional(),
    status: z
      .string()
      .transform((value) => [...new Set(value.split(','))])
      .pipe(z.array(bookingStatusSchema).min(1))
      .optional(),
    q: z
      .string()
      .trim()
      .max(BOOKING_SEARCH_MAX_LENGTH)
      .transform((value) => value || undefined)
      .optional(),
    page: queryInt(1, 100_000).optional(),
    pageSize: queryInt(1, BOOKINGS_PAGE_SIZE_MAX).optional(),
  })
  .superRefine(({ from, to }, ctx) => {
    const days = daysInRange(from, to);
    if (days < 1)
      ctx.addIssue({ code: 'custom', path: ['to'], message: 'End on or after the start date.' });
    else if (days > DEPARTURE_RANGE_MAX_DAYS)
      ctx.addIssue({
        code: 'custom',
        path: ['to'],
        message: `Use at most ${DEPARTURE_RANGE_MAX_DAYS} days.`,
      });
  });
export type ListBookingsQuery = z.input<typeof listBookingsQuerySchema>;

export const bookingsResponseSchema = z.object({
  bookings: z.array(bookingSchema),
  /** True when more than BOOKINGS_LIST_MAX matched; narrow the range. Never true for a page. */
  truncated: z.boolean(),
  /** With `page`: how many bookings matched, over every page. */
  total: z.int().optional(),
});
export type BookingsResponse = z.infer<typeof bookingsResponseSchema>;

/** POST .../bookings/:bookingId/cancel */
export const cancelBookingRequestSchema = z.object({ reason: cancelReasonSchema });
export type CancelBookingRequest = z.input<typeof cancelBookingRequestSchema>;

/** POST .../bookings/:bookingId/approve: a guest's request (ADR-0004 decision 3). */
export const approveRequestSchema = z.strictObject({});
export type ApproveRequest = z.input<typeof approveRequestSchema>;

/**
 * POST .../bookings/:bookingId/decline. The note stays with the business: the guest is told only
 * that the request was declined (owner decision, 2026-12-08).
 */
export const declineRequestSchema = z.strictObject({
  note: oneLine(BOOKING_REASON_MAX_LENGTH).optional(),
});
export type DeclineRequest = z.input<typeof declineRequestSchema>;

/** POST .../bookings/:bookingId/status: after the departure starts. */
export const setBookingStatusRequestSchema = z.object({
  status: z.enum(['COMPLETED', 'NO_SHOW']),
});
export type SetBookingStatusRequest = z.input<typeof setBookingStatusRequestSchema>;

/**
 * PATCH .../bookings/:bookingId: the guest's contact details and the notes, sent whole (owner
 * decision, 2026-12-09). Party, departure, price, source and status are not changed here: they
 * move seats or money. A null email removes it.
 */
export const updateBookingRequestSchema = z.strictObject({
  guest: z.strictObject({
    name: guestNameSchema,
    phone: guestPhoneSchema,
    email: guestEmailSchema.nullable(),
  }),
  sourceNote: sourceNoteSchema,
  notes: bookingNotesSchema,
  /**
   * A transfer booking's pick-up and drop-off (ADR-0020). Left out: unchanged. A null drop-off
   * removes it; the pick-up of a transfer cannot be removed.
   */
  pickupPlace: pickupPlaceSchema.optional(),
  dropoffPlace: dropoffPlaceSchema.nullable().optional(),
});
export type UpdateBookingRequest = z.input<typeof updateBookingRequestSchema>;
