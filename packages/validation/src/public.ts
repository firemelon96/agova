import { z } from 'zod';
import { imageSchema, SERVICE_PHOTOS_MAX } from './images';
import { listingDetailsSchema, serviceSeasonSchema } from './listing-details';
import { organizationProfileSchema } from './profile';
import {
  bookingNotesSchema,
  bookingPriceSchema,
  bookingStatusSchema,
  checkRentalLength,
  dropoffPlaceSchema,
  guestEmailSchema,
  guestNameSchema,
  guestPhoneSchema,
  pickupPlaceSchema,
  rentalBookingFields,
  rentalPeriodUnitSchema,
} from './bookings';
import {
  checkOneDeparture,
  daysInRange,
  departureIdSchema,
  departureStartSchema,
  localDateSchema,
  localTimeSchema,
} from './departures';
import {
  CAPACITY_MAX,
  confirmationModeSchema,
  feeCollectionSchema,
  inclusionSchema,
  isoWeekdaySchema,
  itineraryDaySchema,
  serviceIdSchema,
  serviceKindSchema,
  tourTypeSchema,
} from './services';
import { checkNights, checkStayParty, stayPartyFields } from './stays';

// The public booking page (ADR-0004 slice 2): what anyone with the link may read, without an
// account. Only what a guest needs: no statuses, seat counts taken, staff or timestamps.

/** How long an online booking holds its seats while the guest pays the deposit (PD-003). */
export const BOOKING_HOLD_MINUTES = 15;

/**
 * On-request bookings (ADR-0004 decision 3; owner decisions, 2026-12-08): the business replies
 * within this many hours, and never later than the departure's start; otherwise the request
 * expires and its seats go back.
 */
export const REQUEST_REPLY_HOURS = 24;
/** Requests close this many hours before the departure, so the business has time to reply. */
export const REQUEST_CUTOFF_HOURS = 2;
/**
 * Once a request with a deposit is approved, the guest has this many hours to pay it, and never
 * past the departure's start (owner decision, 2026-12-08).
 */
export const REQUEST_PAY_HOURS = 24;
/**
 * A request with a deposit cannot be approved less than this many minutes before the departure:
 * the guest would have no time to pay (owner decision, 2026-12-08, security review).
 */
export const REQUEST_PAY_MIN_MINUTES = 60;

/** Longest date range one public departures request may cover, in days. */
export const PUBLIC_DEPARTURE_RANGE_MAX_DAYS = 31;
/** Most departures one public response returns; `truncated` says when there were more. */
export const PUBLIC_DEPARTURES_LIST_MAX = 500;

export const publicServiceSchema = z.object({
  id: serviceIdSchema,
  name: z.string(),
  description: z.string(),
  /**
   * ON_REQUEST: a booking is a request the business approves or declines (ADR-0004 decision 3).
   */
  confirmationMode: confirmationModeSchema,
  /** A tour, or a transfer on scheduled trips with its route (ADR-0020). */
  kind: serviceKindSchema,
  routeFrom: z.string().nullable(),
  routeTo: z.string().nullable(),
  durationMinutes: z.int(),
  /** A day tour, or a package over several days (ADR-0014); days and nights only on a package. */
  tourType: tourTypeSchema,
  durationDays: z.int().nullable(),
  durationNights: z.int().nullable(),
  /** A package's day-by-day plan and what it includes: information only (ADR-0014 decision 7). */
  itinerary: z.array(itineraryDaySchema),
  inclusions: z.array(inclusionSchema),
  /** False: a private-only tour, with no per-person prices (ADR-0014). */
  joinerEnabled: z.boolean(),
  /**
   * ISO days of the week the tour runs, 1 Monday to 7 Sunday (ADR-0015): the date picker greys out
   * the others.
   */
  operatingWeekdays: z.array(isoWeekdaySchema),
  /**
   * Dates the business closed, from today to SCHEDULE_AHEAD_MAX_DAYS ahead, earliest first: the
   * date picker marks them. Staff notes are not shown.
   */
  closedDates: z.array(localDateSchema),
  /** Null only on a private-only tour. */
  adultPrice: z.int().nullable(),
  childPrice: z.int().nullable(),
  infantPrice: z.int().nullable(),
  privatePrice: z.int().nullable(),
  /** Private rates by group size, in place of a single private price (ADR-0014). */
  privateTiers: z.array(z.object({ upTo: z.int(), amount: z.int() })),
  /** Share of the price paid online when booking (ADR-0005); null: everything on the day. */
  depositPercent: z.int().nullable(),
  /**
   * Whether guests can book (or request) this service on the page. False for services with a
   * deposit while the business cannot take payments online (no connected
   * PayMongo account, or not in pesos; ADR-0005 rule 9): guests contact the business instead.
   */
  bookableOnline: z.boolean(),
  fees: z.array(z.object({ name: z.string(), amount: z.int(), collection: feeCollectionSchema })),
  /** The trip's photos in the business's order, the cover first (ADR-0018). */
  photos: z.array(imageSchema).max(SERVICE_PHOTOS_MAX),
});
export type PublicService = z.infer<typeof publicServiceSchema>;

/**
 * A rental guests can book for a period (ADR-0021). How many items there are is not sent, as a
 * departure's capacity is not: guests see how many are free for the time they pick.
 */
export const publicRentalSchema = z.object({
  id: serviceIdSchema,
  name: z.string(),
  description: z.string(),
  guestsPerUnit: z.int(),
  /** Null: not rented by the hour; the same for the day. */
  hourlyPrice: z.int().nullable(),
  dailyPrice: z.int().nullable(),
  minHours: z.int().nullable(),
  minDays: z.int().nullable(),
  /** Minutes after local midnight: pick-ups every 30 minutes from opening, returns by closing. */
  opensAtMinute: z.int(),
  closesAtMinute: z.int(),
  /** Where guests pick up and return. */
  place: z.string(),
  /** What the business holds at pick-up, shown to guests when they book (decision 2). */
  heldAtPickup: z.string().nullable(),
  depositPercent: z.int().nullable(),
  /** As for PublicService: false while its deposit cannot be paid online. */
  bookableOnline: z.boolean(),
  /** Dates closed for pick-ups, from today on; a rental may run across one. */
  closedDates: z.array(localDateSchema),
  photos: z.array(imageSchema).max(SERVICE_PHOTOS_MAX),
});
export type PublicRental = z.infer<typeof publicRentalSchema>;

/**
 * GET /api/v1/public/organizations/:slug/rentals/:serviceId/availability, with the staff query
 * (rentalAvailabilityQuerySchema): what is free for a period a guest could book. A period that
 * cannot be booked at all (passed, closed, too short, outside opening times) is refused with the
 * reason.
 */
export const publicRentalAvailabilityResponseSchema = z.object({
  availability: z.object({
    startsAt: z.iso.datetime(),
    endsAt: z.iso.datetime(),
    returnDate: localDateSchema,
    returnTime: localTimeSchema,
    /** Items free for the whole period. */
    free: z.int(),
    /**
     * Items a guest can book online right now, at most `free` and half of the rental's items: with
     * a deposit, unpaid holds together take no more (ADR-0005); without one, one booking.
     */
    onlineFree: z.int(),
  }),
});
export type PublicRentalAvailabilityResponse = z.infer<
  typeof publicRentalAvailabilityResponseSchema
>;

/** A listing the guest may open from another: a house's rooms, or the house a room is in. */
const publicStayLinkSchema = z.object({ id: serviceIdSchema, name: z.string() });

/**
 * Accommodation guests can book by the night (ADR-0022): a room type, or an entire house. Season
 * names stay with the team (decision 6): guests get the dates and prices only.
 */
export const publicStaySchema = z.object({
  id: serviceIdSchema,
  name: z.string(),
  description: z.string(),
  /** How many rooms like it; 1 for a house. */
  roomCount: z.int(),
  /** The most guests in one, children included. */
  guestsPerRoom: z.int(),
  adultsIncluded: z.int(),
  /** For each adult above those, per night. */
  extraAdultFee: z.int(),
  /** For nights with no season price. */
  nightlyPrice: z.int(),
  /** Seasons not over yet, by first night. */
  seasons: z.array(
    serviceSeasonSchema.pick({ firstNight: true, lastNight: true, nightlyPrice: true }),
  ),
  minNights: z.int(),
  checkInMinute: z.int(),
  checkOutMinute: z.int(),
  place: z.string(),
  depositPercent: z.int().nullable(),
  /** Days before check-in a deposit is returned in full; null when none is taken. */
  refundDays: z.int().nullable(),
  details: listingDetailsSchema,
  /** The published house these rooms are part of, and a house's own published rooms (decision 14). */
  house: publicStayLinkSchema.nullable(),
  rooms: z.array(publicStayLinkSchema),
  /** As for PublicService: false while its deposit cannot be paid online. */
  bookableOnline: z.boolean(),
  photos: z.array(imageSchema).max(SERVICE_PHOTOS_MAX),
});
export type PublicStay = z.infer<typeof publicStaySchema>;

/** The most nights one GET .../nights answers: the months a guest looks at, and a stay's length. */
export const PUBLIC_STAY_NIGHTS_MAX = 100;

/** GET /api/v1/public/organizations/:slug/accommodation/:serviceId/nights?from=&to= */
export const publicStayNightsQuerySchema = z
  .object({ from: localDateSchema, to: localDateSchema })
  .superRefine(({ from, to }, ctx) => {
    const nights = daysInRange(from, to);
    if (nights < 1 || nights > PUBLIC_STAY_NIGHTS_MAX) {
      ctx.addIssue({
        code: 'custom',
        path: ['to'],
        message:
          nights < 1
            ? 'End on or after the first night.'
            : `Use at most ${PUBLIC_STAY_NIGHTS_MAX} nights.`,
      });
    }
  });
export type PublicStayNightsQuery = z.input<typeof publicStayNightsQuerySchema>;

/**
 * A night, by the date it starts on, for one room online: FREE, LAST (one room left of several),
 * HELD (free, but unpaid online bookings have all they may) or TAKEN (booked, closed, out of use,
 * passed or too far ahead). Never why, nor how many are booked.
 */
export const publicStayNightSchema = z.object({
  night: localDateSchema,
  state: z.enum(['FREE', 'LAST', 'HELD', 'TAKEN']),
});
export type PublicStayNight = z.infer<typeof publicStayNightSchema>;
export const publicStayNightsResponseSchema = z.object({ nights: z.array(publicStayNightSchema) });
export type PublicStayNightsResponse = z.infer<typeof publicStayNightsResponseSchema>;

export const publicOrganizationSchema = z.object({
  slug: z.string(),
  name: z.string(),
  timezone: z.string(),
  currency: z.string(),
});
export type PublicOrganization = z.infer<typeof publicOrganizationSchema>;

/** GET /api/v1/public/organizations/:slug: the business and its published services, by name. */
export const publicCatalogResponseSchema = z.object({
  /** With the business's public page settings (owner decision, 2026-12-08). */
  organization: publicOrganizationSchema.extend({ profile: organizationProfileSchema }),
  services: z.array(publicServiceSchema),
  /** Published rentals, by name (ADR-0021): booked for a period, not on a departure. */
  rentals: z.array(publicRentalSchema),
  /** Published accommodation, by name (ADR-0022): booked by the night. */
  accommodation: z.array(publicStaySchema),
});
export type PublicCatalogResponse = z.infer<typeof publicCatalogResponseSchema>;

/** GET /api/v1/public/organizations/:slug/departures */
export const publicDeparturesQuerySchema = z
  .object({
    from: localDateSchema,
    to: localDateSchema,
    serviceId: serviceIdSchema.optional(),
  })
  .superRefine(({ from, to }, ctx) => {
    const days = daysInRange(from, to);
    if (days < 1)
      ctx.addIssue({ code: 'custom', path: ['to'], message: 'End on or after the start date.' });
    else if (days > PUBLIC_DEPARTURE_RANGE_MAX_DAYS)
      ctx.addIssue({
        code: 'custom',
        path: ['to'],
        message: `Use at most ${PUBLIC_DEPARTURE_RANGE_MAX_DAYS} days.`,
      });
  });
export type PublicDeparturesQuery = z.input<typeof publicDeparturesQuerySchema>;

/**
 * An upcoming departure open to guests: scheduled, not started, not taken by a private group, on a
 * date open for the tour (ADR-0015).
 */
export const publicDepartureSchema = z.object({
  /** Null: an open date with no departure row yet (ADR-0015); booking it creates the departure. */
  id: departureIdSchema.nullable(),
  serviceId: serviceIdSchema,
  startsAt: z.iso.datetime({ offset: true }),
  localDate: localDateSchema,
  localTime: localTimeSchema,
  /** The tour's departure period, such as Morning (ADR-0014); null when scheduled by time. */
  periodName: z.string().nullable(),
  /**
   * 0 when full: full departures are listed so guests see the day's times. A tour's capacity is
   * not sent, so seats sold cannot be worked out; when a private trip is possible, every seat is
   * free.
   */
  seatsLeft: z.int(),
  /**
   * Every seat of a transfer's vehicle, for the picture of its seats (owner decision, 2026-12-30);
   * null on a tour.
   */
  capacity: z.int().nullable(),
  /**
   * Seats a guest can book online right now, at most `seatsLeft`. Fewer for a service with a
   * deposit or booked on request, whose unpaid holds together take at most half of the departure
   * (ADR-0005); 0 means only the business can book the seats left, as for an on-request service
   * within REQUEST_CUTOFF_HOURS of the start. The same rules refuse a booking.
   */
  onlineSeatsLeft: z.int(),
  /**
   * The service offers a private trip and no seat is taken yet (on a package tour, none on the
   * tour's other departures during its days either). The business can book it.
   */
  privateAvailable: z.boolean(),
  /**
   * A guest can book the private trip online: the tour is booked instantly with a deposit, paid
   * within the hold (ADR-0014 decision 6). Otherwise private means contacting the business.
   */
  privateOnline: z.boolean(),
  /**
   * Closed by a private package of the same tour during its days (ADR-0014 decision 5): nothing
   * to book, though no seat on it is taken. `seatsLeft` is then 0; the page says closed, not full.
   */
  closed: z.boolean(),
});
export type PublicDeparture = z.infer<typeof publicDepartureSchema>;

export const publicDeparturesResponseSchema = z.object({
  departures: z.array(publicDepartureSchema),
  truncated: z.boolean(),
});
export type PublicDeparturesResponse = z.infer<typeof publicDeparturesResponseSchema>;

const partyCount = z
  .int('Enter a whole number.')
  .min(0, 'Use zero or more.')
  .max(CAPACITY_MAX, `Use at most ${CAPACITY_MAX}.`);

/**
 * POST /api/v1/public/organizations/:slug/bookings: a guest's booking (ADR-0004 slice 2). Strict:
 * a guest cannot send a source, a price or anything else staff may set.
 */
export const guestBookingRequestSchema = z
  .strictObject({
    /** A new UUID per booking the guest means to make, reused on a retry. */
    idempotencyKey: z.uuid('Send a new UUID as the idempotency key.'),
    /** A departure there is, or `start`: a tour's start on an open date (ADR-0015). */
    departureId: departureIdSchema.optional(),
    start: departureStartSchema.optional(),
    adults: partyCount.min(1, 'Add at least one adult.'),
    children: partyCount.default(0),
    infants: partyCount.default(0),
    /**
     * A private trip: online only on a tour booked instantly with a deposit (ADR-0014 decision 6);
     * the API refuses it otherwise.
     */
    isPrivate: z.boolean().default(false),
    guest: z.strictObject({
      name: guestNameSchema,
      phone: guestPhoneSchema,
      /** Required for an on-request service: the business replies by email (checked by the API). */
      email: guestEmailSchema.optional(),
    }),
    notes: bookingNotesSchema.default(''),
    /** A transfer's pick-up place, required for a transfer; its drop-off is optional (ADR-0020). */
    pickupPlace: pickupPlaceSchema.optional(),
    dropoffPlace: dropoffPlaceSchema.optional(),
    /**
     * Where PayMongo sends the guest back after paying (ADR-0006 decision 5): the hosted booking
     * page, or the widget's. Changes only the page the guest lands on, never the payment.
     */
    returnTo: z.enum(['page', 'embed']).default('page'),
  })
  .superRefine(checkOneDeparture);
export type GuestBookingRequest = z.input<typeof guestBookingRequestSchema>;

/**
 * POST /api/v1/public/organizations/:slug/bookings/rentals: a guest's booking of a rental's items
 * for a period (ADR-0021). Strict, as guestBookingRequestSchema; answered with
 * guestBookingResponseSchema.
 */
export const guestRentalBookingRequestSchema = z
  .strictObject({
    ...rentalBookingFields,
    guest: guestBookingRequestSchema.shape.guest,
    notes: guestBookingRequestSchema.shape.notes,
    returnTo: guestBookingRequestSchema.shape.returnTo,
  })
  .superRefine(checkRentalLength);
export type GuestRentalBookingRequest = z.input<typeof guestRentalBookingRequestSchema>;

/**
 * POST /api/v1/public/organizations/:slug/bookings/stays: a guest's booking of one room, or an
 * entire house, for some nights (ADR-0022). Strict, as guestBookingRequestSchema.
 */
export const guestStayBookingRequestSchema = z
  .strictObject({
    idempotencyKey: guestBookingRequestSchema.shape.idempotencyKey,
    serviceId: serviceIdSchema,
    checkIn: localDateSchema,
    checkOut: localDateSchema,
    ...stayPartyFields,
    guest: guestBookingRequestSchema.shape.guest,
    notes: guestBookingRequestSchema.shape.notes,
    returnTo: guestBookingRequestSchema.shape.returnTo,
    /**
     * What the page showed before the guest booked. Never used to set a price: the booking is
     * refused when the listing's own differ, so nobody pays on terms they did not see.
     */
    shown: z.strictObject({
      totalAmount: z.int().min(0),
      depositAmount: z.int().min(0).nullable(),
      refundDays: z.int().min(0).nullable(),
    }),
  })
  .superRefine(checkNights)
  .superRefine(checkStayParty);
export type GuestStayBookingRequest = z.input<typeof guestStayBookingRequestSchema>;

/** A booking reference: 8 characters without 0, 1, I or O; case and spaces are forgiven. */
export const bookingReferenceSchema = z
  .string()
  .transform((value) => value.replace(/[\s-]/g, '').toUpperCase())
  .pipe(z.string().regex(/^[2-9A-HJ-NP-Z]{8}$/, 'Enter the 8-character booking reference.'));

/**
 * What the guest's booking link shows: no payments, history, notes, source or staff. The phone
 * and email are masked, since anyone holding the link sees the page.
 */
export const guestBookingSchema = z.object({
  reference: z.string(),
  status: bookingStatusSchema,
  businessName: z.string(),
  serviceName: z.string(),
  startsAt: z.iso.datetime(),
  localDate: localDateSchema,
  localTime: localTimeSchema,
  /** The departure period, such as "Morning" (ADR-0014); null for a departure without one. */
  periodName: z.string().nullable(),
  adults: z.int(),
  children: z.int(),
  infants: z.int(),
  /** The group has the departure to itself (ADR-0014). */
  isPrivate: z.boolean(),
  /** A transfer's route, pick-up and drop-off (ADR-0020); nulls on a tour booking. */
  routeFrom: z.string().nullable(),
  routeTo: z.string().nullable(),
  pickupPlace: z.string().nullable(),
  dropoffPlace: z.string().nullable(),
  /** About how long a transfer takes, for the arrival time on its ticket; null on others. */
  travelMinutes: z.int().nullable(),
  /**
   * A rental's items and return (ADR-0021), with what the business holds at pick-up; null on a
   * tour or transfer booking. The pick-up is `startsAt`, and `adults` counts the guests.
   */
  rental: z
    .object({
      count: z.int(),
      unit: rentalPeriodUnitSchema,
      /** Hours or days. */
      length: z.int(),
      returnDate: localDateSchema,
      returnTime: localTimeSchema,
      place: z.string(),
      heldAtPickup: z.string().nullable(),
    })
    .nullable(),
  /**
   * A stay's nights (ADR-0022); null on any other booking. The check-in is `startsAt` and
   * `localDate`, at its check-in time.
   */
  stay: z
    .object({
      rooms: z.int(),
      checkIn: localDateSchema,
      checkOut: localDateSchema,
      nights: z.int(),
      checkInMinute: z.int(),
      checkOutMinute: z.int(),
      place: z.string(),
      /** The terms the deposit was paid under; null without one. */
      refundDays: z.int().nullable(),
    })
    .nullable(),
  guest: z.object({
    name: z.string(),
    /** For example "•••• 4567". */
    phone: z.string(),
    /** For example "a•••@example.com". */
    email: z.string().nullable(),
  }),
  currency: z.string(),
  price: z.object({
    /** Empty when staff set a different price: the lines would not add up to it. */
    lines: bookingPriceSchema.shape.lines,
    payOnDayAmount: z.int(),
    totalAmount: z.int(),
  }),
  /**
   * A request waiting for the business, or approved (ADR-0004 decision 3); null for bookings that
   * are not requests. `replyBy` is when it expires unanswered, while it waits.
   */
  request: z
    .object({
      approved: z.boolean(),
      replyBy: z.iso.datetime().nullable(),
    })
    .nullable(),
  /** What is still to pay: 0 once paid, cancelled or expired. */
  toPayAmount: z.int(),
  /** The deposit paid online (ADR-0005); null when the booking takes none. */
  deposit: z
    .object({
      amount: z.int(),
      /** True once the payment is confirmed by the gateway (never by the browser's return). */
      paid: z.boolean(),
      /** PayMongo's page to pay on, while the booking is PENDING and its hold lasts. */
      payUrl: z.url().nullable(),
      /** When the seats are released if the deposit is not paid. */
      holdExpiresAt: z.iso.datetime().nullable(),
    })
    .nullable(),
});
export type GuestBooking = z.infer<typeof guestBookingSchema>;

/** POST .../bookings (201, or 200 for a retry) and GET .../bookings/:reference?t= */
export const guestBookingResponseSchema = z.object({
  booking: guestBookingSchema,
  /** Signs the booking link: /b/<slug>/bookings/<reference>?t=<token>. */
  token: z.string(),
});
export type GuestBookingResponse = z.infer<typeof guestBookingResponseSchema>;

/** POST /api/v1/public/organizations/:slug/bookings/lookup */
export const bookingLookupRequestSchema = z.strictObject({
  reference: bookingReferenceSchema,
  /** The phone number or email address given when booking. */
  contact: z
    .string()
    .trim()
    .min(1, 'Enter the phone number or email you booked with.')
    .max(254, 'Use at most 254 characters.'),
});
export type BookingLookupRequest = z.input<typeof bookingLookupRequestSchema>;

export const bookingLookupResponseSchema = z.object({ reference: z.string(), token: z.string() });
export type BookingLookupResponse = z.infer<typeof bookingLookupResponseSchema>;
