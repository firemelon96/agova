import { z } from 'zod';
import {
  bookingNotesSchema,
  staffBookingSourceSchema,
  cancelReasonSchema,
  declineRequestSchema,
  createBookingRequestSchema,
  createRentalBookingRequestSchema,
  dropoffPlaceSchema,
  pickupPlaceSchema,
  guestEmailSchema,
  guestNameSchema,
  guestPhoneSchema,
  overrideReasonSchema,
  sourceNoteSchema,
  updateBookingRequestSchema,
  type CreateBookingRequest,
  type CreateRentalBookingRequest,
  type DeclineRequest,
  type UpdateBookingRequest,
} from './bookings';
import { departureKeySchema } from './departures';
import {
  recordablePaymentMethodSchema,
  recordPaymentRequestSchema,
  voidPaymentRequestSchema,
  type RecordPaymentRequest,
} from './payments';
import { guestBookingRequestSchema, type GuestBookingRequest } from './public';
import { parseMoneyInput } from './service-forms';
import { BOOKING_AMOUNT_MAX_MINOR, CAPACITY_MAX, multiLineText, oneLineText } from './services';
import { PAYMENT_NOTE_MAX_LENGTH, PAYMENT_REFERENCE_MAX_LENGTH } from './payments';

// Form schemas for the booking pages. Counts and amounts are typed as text; these schemas turn
// the form into the API's request, with each error on the field it belongs to. The API checks
// everything again and decides.

const AMOUNT_HINT = 'Enter an amount such as 1400 or 1,400.50.';

function count(min: number, minMessage: string) {
  return z
    .string()
    .trim()
    .regex(/^\d{1,3}$/, 'Enter a whole number.')
    .transform(Number)
    .pipe(z.int().min(min, minMessage).max(CAPACITY_MAX, `Use at most ${CAPACITY_MAX}.`));
}

/** An amount typed in major units, as minor units above zero (empty is refused). */
function amount(emptyMessage: string) {
  return z
    .string()
    .transform((value, ctx) => {
      const parsed = parseMoneyInput(value);
      if (parsed === null || parsed === undefined) {
        ctx.addIssue({ code: 'custom', message: parsed === null ? emptyMessage : AMOUNT_HINT });
        return z.NEVER;
      }
      return parsed;
    })
    .pipe(z.int().min(0).max(BOOKING_AMOUNT_MAX_MINOR, 'This amount is too large.'));
}

/**
 * A transfer booking's places (ADR-0020 decision 4): typed as text, empty when not given. The
 * form knows whether the trip is a transfer (`transfer`) and asks for the pick-up place; the API
 * checks again.
 */
const placeFields = {
  transfer: z.boolean(),
  pickupPlace: z.string(),
  dropoffPlace: z.string(),
};

function checkPlaces(
  values: { transfer: boolean; pickupPlace: string; dropoffPlace: string },
  ctx: z.RefinementCtx,
  pickupMessage: string,
) {
  if (!values.transfer) return;
  const pickup = values.pickupPlace.trim();
  const checked =
    pickup === ''
      ? { success: false as const, message: pickupMessage }
      : pickupPlaceSchema.safeParse(pickup);
  if (!checked.success) {
    ctx.addIssue({
      code: 'custom',
      path: ['pickupPlace'],
      message: 'message' in checked ? checked.message : (checked.error.issues[0]?.message ?? ''),
    });
  }
  const dropoff = values.dropoffPlace.trim();
  const dropped = dropoff === '' ? null : dropoffPlaceSchema.safeParse(dropoff);
  if (dropped && !dropped.success) {
    ctx.addIssue({
      code: 'custom',
      path: ['dropoffPlace'],
      message: dropped.error.issues[0]?.message ?? '',
    });
  }
}

/** The new-booking form. Its output is the body of POST .../bookings. */
export const bookingFormSchema = z
  .object({
    /** Made when the form opens; the same key on a retry returns the booking already made. */
    idempotencyKey: z.uuid(),
    /** The departure, or an open date's start, as departureKey names it (ADR-0015). */
    departure: departureKeySchema,
    adults: count(1, 'Add at least one adult.'),
    children: count(0, 'Use zero or more.'),
    infants: count(0, 'Use zero or more.'),
    isPrivate: z.boolean(),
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
    ...placeFields,
    override: z.boolean(),
    overrideAmount: z.string(),
    overrideReason: z.string(),
  })
  .superRefine((values, ctx) => {
    checkPlaces(values, ctx, 'Enter where to pick the guest up.');
    if (!values.override) return;
    const parsed = amount('Enter the price to charge.').safeParse(values.overrideAmount);
    if (!parsed.success) {
      ctx.addIssue({
        code: 'custom',
        path: ['overrideAmount'],
        message: parsed.error.issues[0]?.message ?? AMOUNT_HINT,
      });
    }
    const reason = overrideReasonSchema.safeParse(values.overrideReason);
    if (!reason.success) {
      ctx.addIssue({
        code: 'custom',
        path: ['overrideReason'],
        message: reason.error.issues[0]?.message ?? 'Give a reason for the price.',
      });
    }
  })
  .transform((values): CreateBookingRequest => {
    const email = values.guestEmail.toLowerCase();
    return {
      idempotencyKey: values.idempotencyKey,
      ...values.departure,
      adults: values.adults,
      children: values.children,
      infants: values.infants,
      isPrivate: values.isPrivate,
      source: values.source,
      sourceNote: values.sourceNote,
      guest: {
        name: values.guestName,
        phone: values.guestPhone,
        ...(email === '' ? {} : { email }),
      },
      notes: values.notes,
      ...(values.transfer
        ? {
            pickupPlace: values.pickupPlace.trim(),
            ...(values.dropoffPlace.trim() === ''
              ? {}
              : { dropoffPlace: values.dropoffPlace.trim() }),
          }
        : {}),
      ...(values.override
        ? {
            priceOverride: {
              amount: parseMoneyInput(values.overrideAmount) ?? 0,
              reason: values.overrideReason.trim(),
            },
          }
        : {}),
    };
  })
  .pipe(createBookingRequestSchema);
export type BookingFormValues = z.input<typeof bookingFormSchema>;
export type BookingFormOutput = z.output<typeof bookingFormSchema>;

/** A count typed as text, from 1: items or guests on a rental booking. */
function wholeFrom1(emptyMessage: string) {
  return z
    .string()
    .trim()
    .min(1, emptyMessage)
    .regex(/^\d{1,4}$/, 'Enter a whole number.')
    .transform(Number);
}

/**
 * The staff New booking form for a rental (ADR-0021; boards RentalNewBooking and
 * RentalNewBookingReview). Its output is the body of POST .../bookings/rentals. A staff rental
 * booking is confirmed when saved, with no deposit, as a staff tour booking (owner, 2026-12-23).
 */
export const rentalBookingFormSchema = z
  .object({
    idempotencyKey: z.uuid(),
    serviceId: z.string().min(1, 'Pick what is being rented.'),
    date: z.string().min(1, 'Pick the pick-up date.'),
    startTime: z.string().min(1, 'Pick the pick-up time.'),
    unit: z.enum(['HOUR', 'DAY'], 'Pick hours or days.'),
    length: wholeFrom1('Pick how long.'),
    count: wholeFrom1('Enter how many.'),
    guests: wholeFrom1('Enter how many guests.'),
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
  .transform((values): CreateRentalBookingRequest => {
    const email = values.guestEmail.toLowerCase();
    return {
      idempotencyKey: values.idempotencyKey,
      serviceId: values.serviceId,
      date: values.date,
      startTime: values.startTime,
      unit: values.unit,
      length: values.length,
      count: values.count,
      guests: values.guests,
      source: values.source,
      sourceNote: values.sourceNote,
      guest: {
        name: values.guestName,
        phone: values.guestPhone,
        ...(email === '' ? {} : { email }),
      },
      notes: values.notes,
    };
  })
  .pipe(createRentalBookingRequestSchema);
export type RentalBookingFormValues = z.input<typeof rentalBookingFormSchema>;
export type RentalBookingFormOutput = z.output<typeof rentalBookingFormSchema>;

/** The rental booking form before anything is typed; the key is made when the form opens. */
export function emptyRentalBookingForm(
  idempotencyKey: string,
  serviceId = '',
): RentalBookingFormValues {
  return {
    idempotencyKey,
    serviceId,
    date: '',
    startTime: '',
    unit: 'DAY',
    length: '1',
    count: '1',
    guests: '1',
    source: '',
    sourceNote: '',
    guestName: '',
    guestPhone: '',
    guestEmail: '',
    notes: '',
  };
}

/** The edit-booking form (guest and notes only). Its output is the body of PATCH .../bookings/:id. */
export const editBookingFormSchema = z
  .object({
    guestName: guestNameSchema,
    guestPhone: guestPhoneSchema,
    guestEmail: z
      .string()
      .trim()
      .refine(
        (value) => value === '' || guestEmailSchema.safeParse(value).success,
        'Enter a valid email address.',
      ),
    sourceNote: sourceNoteSchema,
    notes: bookingNotesSchema,
    ...placeFields,
  })
  .superRefine((values, ctx) => checkPlaces(values, ctx, 'Enter where to pick the guest up.'))
  .transform((values): UpdateBookingRequest => {
    const email = values.guestEmail.toLowerCase();
    return {
      guest: {
        name: values.guestName,
        phone: values.guestPhone,
        email: email === '' ? null : email,
      },
      sourceNote: values.sourceNote,
      notes: values.notes,
      // A tour booking sends no places; a transfer's drop-off is removed when emptied.
      ...(values.transfer
        ? {
            pickupPlace: values.pickupPlace.trim(),
            dropoffPlace: values.dropoffPlace.trim() === '' ? null : values.dropoffPlace.trim(),
          }
        : {}),
    };
  })
  .pipe(updateBookingRequestSchema);
export type EditBookingFormValues = z.input<typeof editBookingFormSchema>;
export type EditBookingFormOutput = z.output<typeof editBookingFormSchema>;

/** The edit form filled in from a booking. */
export function editBookingForm(booking: {
  guest: { name: string; phone: string; email: string | null };
  sourceNote: string;
  notes: string;
  pickupPlace: string | null;
  dropoffPlace: string | null;
  /** Null for a rental, which has no places (ADR-0021). */
  departure: { routeFrom: string | null } | null;
}): EditBookingFormValues {
  return {
    guestName: booking.guest.name,
    guestPhone: booking.guest.phone,
    guestEmail: booking.guest.email ?? '',
    sourceNote: booking.sourceNote,
    notes: booking.notes,
    transfer: (booking.departure?.routeFrom ?? null) !== null,
    pickupPlace: booking.pickupPlace ?? '',
    dropoffPlace: booking.dropoffPlace ?? '',
  };
}

/** The form's fields before anything is typed; the key is made when the form opens. */
export function emptyBookingForm(idempotencyKey: string, departure = ''): BookingFormValues {
  return {
    idempotencyKey,
    departure,
    adults: '1',
    children: '0',
    infants: '0',
    isPrivate: false,
    source: '',
    sourceNote: '',
    guestName: '',
    guestPhone: '',
    guestEmail: '',
    notes: '',
    transfer: false,
    pickupPlace: '',
    dropoffPlace: '',
    override: false,
    overrideAmount: '',
    overrideReason: '',
  };
}

/**
 * The guest's booking form on the public page (ADR-0004 slice 2). Output: the body of
 * POST /api/v1/public/organizations/:slug/bookings. Shared or private, among the modes the
 * departure offers online (ADR-0014 decision 6).
 */
const guestFormFields = z.object({
  /** Made when the form opens; the same key on a retry returns the booking already made. */
  idempotencyKey: z.uuid(),
  /** The departure, or an open date's start, as departureKey names it (ADR-0015). */
  departure: departureKeySchema,
  adults: count(1, 'Add at least one adult.'),
  children: count(0, 'Use zero or more.'),
  infants: count(0, 'Use zero or more.'),
  isPrivate: z.boolean(),
  // Guests read "your", not "the guest's"; the shared schema checks the rest.
  guestName: z.string().trim().min(1, 'Enter your name.').pipe(guestNameSchema),
  guestPhone: guestPhoneSchema,
  guestEmail: z
    .string()
    .trim()
    .refine(
      (value) => value === '' || guestEmailSchema.safeParse(value).success,
      'Enter a valid email address.',
    ),
  notes: bookingNotesSchema,
  ...placeFields,
});

const GUEST_PICKUP_MESSAGE = 'Enter where to pick you up.';

/** The guest of a request, from the form's fields; an empty email is left out. */
function guestOf(values: { guestName: string; guestPhone: string; guestEmail: string }) {
  const email = values.guestEmail.toLowerCase();
  return {
    name: values.guestName,
    phone: values.guestPhone,
    ...(email === '' ? {} : { email }),
  };
}

function toGuestRequest(values: z.output<typeof guestFormFields>): GuestBookingRequest {
  return {
    idempotencyKey: values.idempotencyKey,
    ...values.departure,
    adults: values.adults,
    children: values.children,
    infants: values.infants,
    isPrivate: values.isPrivate,
    guest: guestOf(values),
    notes: values.notes,
    // A tour booking sends no places; a transfer's empty drop-off is left out (ADR-0020).
    ...(values.transfer
      ? {
          pickupPlace: values.pickupPlace.trim(),
          ...(values.dropoffPlace.trim() === ''
            ? {}
            : { dropoffPlace: values.dropoffPlace.trim() }),
        }
      : {}),
  };
}

export const guestBookingFormSchema = guestFormFields
  .superRefine((values, ctx) => checkPlaces(values, ctx, GUEST_PICKUP_MESSAGE))
  .transform(toGuestRequest)
  .pipe(guestBookingRequestSchema);

/**
 * The same form for an on-request service (ADR-0004 decision 3): the email is required, since
 * the business answers the request by email (owner decision, 2026-12-08).
 */
export const guestRequestFormSchema = guestFormFields
  .extend({
    guestEmail: z
      .string()
      .trim()
      .min(1, 'Enter your email: the business answers your request by email.')
      .refine((value) => guestEmailSchema.safeParse(value).success, 'Enter a valid email address.'),
  })
  .superRefine((values, ctx) => checkPlaces(values, ctx, GUEST_PICKUP_MESSAGE))
  .transform(toGuestRequest)
  .pipe(guestBookingRequestSchema);
export type GuestBookingFormValues = z.input<typeof guestBookingFormSchema>;
export type GuestBookingFormOutput = z.output<typeof guestBookingFormSchema>;

export function emptyGuestBookingForm(
  idempotencyKey: string,
  departure: string,
  isPrivate = false,
  transfer = false,
): GuestBookingFormValues {
  return {
    idempotencyKey,
    departure,
    adults: '1',
    children: '0',
    infants: '0',
    isPrivate,
    guestName: '',
    guestPhone: '',
    guestEmail: '',
    notes: '',
    transfer,
    pickupPlace: '',
    dropoffPlace: '',
  };
}

/**
 * A guest's details on a rental's booking form (ADR-0021; RentalBook board): what, when and how
 * many were picked on the rental's page and join the output in the request.
 */
export const guestRentalFormSchema = guestFormFields
  .pick({ guestName: true, guestPhone: true, guestEmail: true, notes: true })
  .transform((values) => ({ guest: guestOf(values), notes: values.notes }));
export type GuestRentalFormValues = z.input<typeof guestRentalFormSchema>;
export type GuestRentalFormOutput = z.output<typeof guestRentalFormSchema>;

/** The record-payment and record-refund forms. Output: POST .../payments or .../refunds. */
export const paymentFormSchema = z
  .object({
    idempotencyKey: z.uuid(),
    amount: amount('Enter the amount.').pipe(z.int().min(1, 'Enter an amount above zero.')),
    method: z.string().min(1, 'Pick how it was paid.').pipe(recordablePaymentMethodSchema),
    reference: oneLineText(PAYMENT_REFERENCE_MAX_LENGTH),
    note: multiLineText(PAYMENT_NOTE_MAX_LENGTH),
  })
  .transform((values): RecordPaymentRequest => values)
  .pipe(recordPaymentRequestSchema);
export type PaymentFormValues = z.input<typeof paymentFormSchema>;
export type PaymentFormOutput = z.output<typeof paymentFormSchema>;

export function emptyPaymentForm(idempotencyKey: string): PaymentFormValues {
  return { idempotencyKey, amount: '', method: '', reference: '', note: '' };
}

/** The cancel-booking dialog. */
export const cancelBookingFormSchema = z.object({ reason: cancelReasonSchema });
export type CancelBookingFormValues = z.input<typeof cancelBookingFormSchema>;

/**
 * The decline-request dialog (ADR-0004 decision 3). The note is optional and stays with the
 * business; empty sends none.
 */
export const declineRequestFormSchema = z
  .object({ note: declineRequestSchema.shape.note.unwrap() })
  .transform(({ note }): DeclineRequest => (note === '' ? {} : { note }));
export type DeclineRequestFormValues = z.input<typeof declineRequestFormSchema>;

/** The void-payment dialog. */
export const voidPaymentFormSchema = voidPaymentRequestSchema;
export type VoidPaymentFormValues = z.input<typeof voidPaymentFormSchema>;
