import { z } from 'zod';
import {
  CAPACITY_MAX,
  confirmationModeSchema,
  ALL_WEEKDAYS,
  DEPARTURE_PERIODS_MAX,
  operatingWeekdaysSchema,
  departurePeriodSchema,
  DEPOSIT_PERCENT_MAX,
  DEPOSIT_PERCENT_MIN,
  depositPercentSchema,
  feeCollectionSchema,
  feeNameSchema,
  hasPrivateOption,
  INCLUSIONS_MAX,
  ITINERARY_DESCRIPTION_MAX_LENGTH,
  multiLineText,
  inclusionSchema,
  ITINERARY_ITEM_MAX_LENGTH,
  ITINERARY_ITEMS_MAX,
  itineraryDaySchema,
  moneySchema,
  PACKAGE_DAYS_MAX,
  PRIVATE_TIERS_MAX,
  privateTiersSchema,
  routePlaceSchema,
  SERVICE_DURATION_MAX_MINUTES,
  SERVICE_FEES_MAX,
  serviceDescriptionSchema,
  departureServiceKindSchema,
  serviceNameSchema,
  tourConfigIssues,
  tourTypeSchema,
  type Service,
  type TourConfig,
} from './services';
import {
  RENTAL_TIME_STEP_MINUTES,
  rentalConfigIssues,
  rentalFieldsSchema,
  type CreateRentalRequest,
  type RentalConfig,
} from './rentals';

// Form schemas for the service pages. People type amounts in pesos ("1,400.50"), a day tour's
// duration in hours and minutes and a package's in days and nights; these schemas turn them into
// the API's centavos and minutes. The API checks
// everything again and decides.

const MONEY_INPUT = /^(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?$/;

/**
 * An amount typed in major units, as whole minor units: "1,400.50" is 140050, "0" is 0.
 * Returns null for an empty field and undefined for anything that is not an amount. Works on the
 * digits, never on floating point.
 */
export function parseMoneyInput(value: string): number | null | undefined {
  const text = value.trim();
  if (text === '') return null;
  if (!MONEY_INPUT.test(text)) return undefined;
  const [whole = '0', fraction = ''] = text.replaceAll(',', '').split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

/** Minor units as the text a money field shows: 140050 is "1400.50", 140000 is "1400". */
export function formatMoneyInput(minor: number | null): string {
  if (minor === null) return '';
  const whole = Math.trunc(minor / 100);
  const cents = minor % 100;
  return cents === 0 ? String(whole) : `${whole}.${String(cents).padStart(2, '0')}`;
}

const AMOUNT_HINT = 'Enter an amount such as 1400 or 1,400.50.';

function money(required: boolean) {
  return z
    .string()
    .transform((value, ctx) => {
      const parsed = parseMoneyInput(value);
      if (parsed === undefined || (parsed === null && required)) {
        ctx.addIssue({ code: 'custom', message: parsed === null ? 'Enter a price.' : AMOUNT_HINT });
        return z.NEVER;
      }
      return parsed;
    })
    .pipe(required ? moneySchema : moneySchema.nullable());
}

function wholeNumber(message: string) {
  return z
    .string()
    .trim()
    .regex(/^\d{1,6}$/, message)
    .transform(Number);
}

const DEPOSIT_HINT = `Enter a whole percentage from ${DEPOSIT_PERCENT_MIN} to ${DEPOSIT_PERCENT_MAX}, or leave it empty.`;

/** Empty: no deposit. "30" or "30%": 30 percent. */
function depositField() {
  return z
    .string()
    .trim()
    .transform((value, ctx) => {
      const text = value.replace(/\s*%$/, '');
      if (text === '') return null;
      if (!/^\d{1,3}$/.test(text)) {
        ctx.addIssue({ code: 'custom', message: DEPOSIT_HINT });
        return z.NEVER;
      }
      return Number(text);
    })
    .pipe(depositPercentSchema);
}

const durationMessage = `Use between 1 minute and ${SERVICE_DURATION_MAX_MINUTES / 60} hours.`;

/** An optional whole number: empty is null. */
function optionalWhole(message: string) {
  return z
    .string()
    .trim()
    .regex(/^\d{0,6}$/, message)
    .transform((value) => (value === '' ? null : Number(value)));
}

/**
 * Who can book a tour (ADR-0014 decision 2): joiners sharing a departure's seats, private groups
 * taking every seat, or both. Stored as `joinerEnabled` and a private price.
 */
export const bookingModesSchema = z.enum(['BOTH', 'JOINERS', 'PRIVATE']);
export type BookingModes = z.infer<typeof bookingModesSchema>;

/** How a private trip is priced: one price for the group, or rates by group size. */
export const privatePricingSchema = z.enum(['GROUP', 'TIERS']);
export type PrivatePricing = z.infer<typeof privatePricingSchema>;

/** One line per item, empty lines dropped. */
const itemLines = z
  .string()
  .transform((text) =>
    text
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line !== ''),
  )
  .pipe(
    z
      .array(
        z
          .string()
          .max(
            ITINERARY_ITEM_MAX_LENGTH,
            `Keep each line to ${ITINERARY_ITEM_MAX_LENGTH} characters.`,
          ),
      )
      .max(ITINERARY_ITEMS_MAX, `Use at most ${ITINERARY_ITEMS_MAX} lines.`),
  );

const itineraryDayFields = itineraryDaySchema.shape;

/** A route end: empty is null, for a tour; the rules ask a transfer for both (ADR-0020). */
const routePlaceField = z
  .string()
  .trim()
  .transform((value) => (value === '' ? null : value))
  .pipe(routePlaceSchema.nullable());

/** The form's fields, before the rules across them. */
const serviceFormFields = z.object({
  /** Tour or transfer (ADR-0020): chosen when the service is made. */
  kind: departureServiceKindSchema,
  routeFrom: routePlaceField,
  routeTo: routePlaceField,
  name: serviceNameSchema,
  description: serviceDescriptionSchema,
  tourType: tourTypeSchema,
  durationHours: optionalWhole('Enter whole hours.'),
  durationMinutes: optionalWhole('Enter whole minutes.').pipe(
    z.int().max(59, 'Use 0 to 59 minutes.').nullable(),
  ),
  durationDays: optionalWhole('Enter whole days.'),
  durationNights: optionalWhole('Enter whole nights.'),
  defaultCapacity: wholeNumber('Enter a whole number.').pipe(
    z.int().min(1, 'Use at least 1 seat.').max(CAPACITY_MAX, `Use at most ${CAPACITY_MAX} seats.`),
  ),
  bookingModes: bookingModesSchema,
  adultPrice: money(false),
  childPrice: money(false),
  infantPrice: money(false),
  privatePrice: money(false),
  privatePricing: privatePricingSchema,
  /** Rates by group size: "up to 2" guests, "2000" for the group. */
  privateTiers: z
    .array(
      z.object({
        upTo: wholeNumber('Enter a whole number of guests.').pipe(
          z
            .int()
            .min(1, 'Use at least 1 guest.')
            .max(CAPACITY_MAX, `Use at most ${CAPACITY_MAX} guests.`),
        ),
        // Required: never null; the transform only narrows the type.
        amount: money(true).transform((amount) => amount ?? 0),
      }),
    )
    .max(PRIVATE_TIERS_MAX, `Use at most ${PRIVATE_TIERS_MAX} rates.`),
  confirmationMode: confirmationModeSchema,
  depositPercent: depositField(),
  departurePeriods: z
    .array(departurePeriodSchema)
    .max(DEPARTURE_PERIODS_MAX, `Use at most ${DEPARTURE_PERIODS_MAX} departure periods.`),
  /** A package's days, in order: the first row is day 1. */
  itinerary: z
    .array(
      z.object({
        title: itineraryDayFields.title,
        description: multiLineText(ITINERARY_DESCRIPTION_MAX_LENGTH),
        activities: itemLines,
        destinations: itemLines,
      }),
    )
    .max(PACKAGE_DAYS_MAX, `Use at most ${PACKAGE_DAYS_MAX} days.`),
  inclusions: z.array(inclusionSchema).max(INCLUSIONS_MAX, `Use at most ${INCLUSIONS_MAX} items.`),
  /** The days of the week the tour runs (ADR-0015). */
  operatingWeekdays: operatingWeekdaysSchema,
});
type ServiceFormFields = z.output<typeof serviceFormFields>;

/**
 * The API's request body: the fields the tour type and booking modes do not use are cleared. A
 * transfer is never a package and has no departure periods, itinerary or inclusions (ADR-0020).
 */
function toServiceRequest(v: ServiceFormFields) {
  const transfer = v.kind === 'TRANSFER';
  const isPackage = !transfer && v.tourType === 'PACKAGE';
  const joiners = v.bookingModes !== 'PRIVATE';
  const privateTrips = v.bookingModes !== 'JOINERS';
  const tiers = privateTrips && v.privatePricing === 'TIERS';
  return {
    kind: v.kind,
    routeFrom: transfer ? v.routeFrom : null,
    routeTo: transfer ? v.routeTo : null,
    name: v.name,
    description: v.description,
    tourType: isPackage ? ('PACKAGE' as const) : ('DAY' as const),
    durationMinutes: isPackage ? null : (v.durationHours ?? 0) * 60 + (v.durationMinutes ?? 0),
    durationDays: isPackage ? v.durationDays : null,
    durationNights: isPackage ? v.durationNights : null,
    defaultCapacity: v.defaultCapacity,
    joinerEnabled: joiners,
    adultPrice: joiners ? v.adultPrice : null,
    childPrice: joiners ? v.childPrice : null,
    infantPrice: joiners ? v.infantPrice : null,
    privatePrice: privateTrips && !tiers ? v.privatePrice : null,
    privateTiers: tiers ? v.privateTiers : [],
    confirmationMode: v.confirmationMode,
    depositPercent: v.depositPercent,
    departurePeriods: transfer ? [] : v.departurePeriods,
    itinerary: isPackage ? v.itinerary.map((day, i) => ({ ...day, day: i + 1 })) : [],
    inclusions: isPackage ? v.inclusions : [],
    operatingWeekdays: v.operatingWeekdays,
  };
}

/** Where a tour rule's message shows in the form. */
const ISSUE_FIELD: Partial<Record<keyof TourConfig, keyof ServiceFormFields>> = {
  routeFrom: 'routeFrom',
  routeTo: 'routeTo',
  durationDays: 'durationDays',
  durationNights: 'durationNights',
  itinerary: 'itinerary',
  inclusions: 'inclusions',
  departurePeriods: 'departurePeriods',
  joinerEnabled: 'bookingModes',
  privateTiers: 'privateTiers',
};

/**
 * The create and edit form of a service (ADR-0004, ADR-0014). Its output is the API's request
 * body; the API checks the same rules again and decides.
 */
export const serviceFormSchema = serviceFormFields
  .superRefine((v, ctx) => {
    const issue = (path: string, message: string) =>
      ctx.addIssue({ code: 'custom', path: [path], message });
    if (v.kind === 'TRANSFER' || v.tourType === 'DAY') {
      if (v.durationHours === null) issue('durationHours', 'Enter whole hours.');
      else {
        const total = v.durationHours * 60 + (v.durationMinutes ?? 0);
        if (total < 1 || total > SERVICE_DURATION_MAX_MINUTES)
          issue('durationHours', durationMessage);
      }
    }
    if (v.bookingModes !== 'PRIVATE' && v.adultPrice === null)
      issue('adultPrice', 'Enter a price.');
    if (v.bookingModes !== 'JOINERS') {
      if (v.privatePricing === 'GROUP' && v.privatePrice === null) {
        issue(
          'privatePrice',
          v.kind === 'TRANSFER'
            ? 'Enter the whole vehicle price.'
            : 'Enter the private trip price.',
        );
      }
      if (v.privatePricing === 'TIERS') {
        if (v.privateTiers.length === 0) issue('privateTiers', 'Add at least one rate.');
        else if (!privateTiersSchema.safeParse(v.privateTiers).success) {
          issue(
            'privateTiers',
            'List the rates from the smallest group up, each for more guests than the one before.',
          );
        }
      }
    }
    // The rules across fields the form does not already check above.
    for (const rule of tourConfigIssues(toServiceRequest(v))) {
      const field = ISSUE_FIELD[rule.path];
      if (field) issue(field, rule.message);
    }
  })
  .transform(toServiceRequest);
export type ServiceFormValues = z.input<typeof serviceFormSchema>;
export type ServiceFormOutput = z.output<typeof serviceFormSchema>;

/** A new service's form: an empty draft day tour, for joiners, that confirms instantly. */
export const EMPTY_SERVICE_FORM: ServiceFormValues = {
  kind: 'TOUR',
  routeFrom: '',
  routeTo: '',
  name: '',
  description: '',
  tourType: 'DAY',
  durationHours: '',
  durationMinutes: '0',
  durationDays: '',
  durationNights: '',
  defaultCapacity: '',
  bookingModes: 'JOINERS',
  adultPrice: '',
  childPrice: '',
  infantPrice: '',
  privatePrice: '',
  privatePricing: 'GROUP',
  privateTiers: [],
  confirmationMode: 'INSTANT',
  depositPercent: '',
  departurePeriods: [],
  itinerary: [],
  inclusions: [],
  operatingWeekdays: [...ALL_WEEKDAYS],
};

/** How a service's booking modes show in the form. */
export function bookingModesOf(
  service: Pick<Service, 'joinerEnabled' | 'privatePrice' | 'privateTiers'>,
): BookingModes {
  if (!service.joinerEnabled) return 'PRIVATE';
  return hasPrivateOption(service) ? 'BOTH' : 'JOINERS';
}

/** An existing service as form values, for editing. */
export function serviceToFormValues(service: Service): ServiceFormValues {
  // A rental has its own settings and form (ADR-0021); this form is for tours and transfers.
  if (service.kind === 'RENTAL') throw new Error('A rental is not edited in the service form.');
  if (service.kind === 'ACCOMMODATION') {
    throw new Error('Accommodation is not edited in the service form.');
  }
  const minutes = service.durationMinutes;
  const isPackage = service.tourType === 'PACKAGE';
  return {
    kind: service.kind,
    routeFrom: service.routeFrom ?? '',
    routeTo: service.routeTo ?? '',
    name: service.name,
    description: service.description,
    tourType: service.tourType,
    durationHours: isPackage ? '' : String(Math.trunc(minutes / 60)),
    durationMinutes: isPackage ? '0' : String(minutes % 60),
    durationDays: service.durationDays === null ? '' : String(service.durationDays),
    durationNights: service.durationNights === null ? '' : String(service.durationNights),
    defaultCapacity: String(service.defaultCapacity),
    bookingModes: bookingModesOf(service),
    adultPrice: formatMoneyInput(service.adultPrice),
    childPrice: formatMoneyInput(service.childPrice),
    infantPrice: formatMoneyInput(service.infantPrice),
    privatePrice: formatMoneyInput(service.privatePrice),
    privatePricing: service.privateTiers.length > 0 ? 'TIERS' : 'GROUP',
    privateTiers: service.privateTiers.map((tier) => ({
      upTo: String(tier.upTo),
      amount: formatMoneyInput(tier.amount),
    })),
    confirmationMode: service.confirmationMode,
    depositPercent: service.depositPercent === null ? '' : String(service.depositPercent),
    departurePeriods: service.departurePeriods.map((p) => ({ ...p })),
    itinerary: service.itinerary.map((day) => ({
      title: day.title,
      description: day.description,
      activities: day.activities.join('\n'),
      destinations: day.destinations.join('\n'),
    })),
    inclusions: service.inclusions.map((i) => ({ ...i })),
    operatingWeekdays: [...service.operatingWeekdays],
  };
}

/** The fees form. Its output is the body of PUT .../fees. */
export const serviceFeesFormSchema = z.object({
  fees: z
    .array(
      z.object({
        name: feeNameSchema,
        amount: money(true),
        collection: feeCollectionSchema,
      }),
    )
    .max(SERVICE_FEES_MAX, `Use at most ${SERVICE_FEES_MAX} fees.`),
});
export type ServiceFeesFormValues = z.input<typeof serviceFeesFormSchema>;
export type ServiceFeesFormOutput = z.output<typeof serviceFeesFormSchema>;

export function feesToFormValues(service: Service): ServiceFeesFormValues {
  return {
    fees: service.fees.map(({ name, amount, collection }) => ({
      name,
      amount: formatMoneyInput(amount),
      collection,
    })),
  };
}

// The rental form (ADR-0021 decision 5; NewRental and RentalService boards). Prices are typed in
// pesos and times as HH:MM; its output is the body of POST .../services/rentals, and of PATCH
// .../services/:serviceId/rental with every field.

/** How a rental is rented: by the hour, the day or both (decision 5). */
export const rentedBySchema = z.enum(['HOUR', 'DAY', 'BOTH']);
export type RentedBy = z.infer<typeof rentedBySchema>;

const RENTAL_TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** "07:30" as 450 minutes after midnight. */
function timeInput() {
  return z
    .string()
    .trim()
    .regex(RENTAL_TIME, 'Pick a time.')
    .transform((value) => {
      const [h = 0, m = 0] = value.split(':').map(Number);
      return h * 60 + m;
    })
    .refine((m) => m % RENTAL_TIME_STEP_MINUTES === 0, 'Use the hour or the half hour.');
}

/** Minutes after midnight as a time field's "HH:MM"; closing at midnight (1440) is "00:00". */
export function minuteToTimeInput(minute: number): string {
  const m = minute % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

const FORM_PATH: Record<keyof RentalConfig, string> = {
  hourlyPrice: 'hourlyPrice',
  dailyPrice: 'dailyPrice',
  minHours: 'minHours',
  minDays: 'minDays',
  opensAtMinute: 'opensAt',
  closesAtMinute: 'closesAt',
};

export const rentalFormSchema = z
  .object({
    name: z.string(),
    description: z.string(),
    itemCount: wholeNumber('Enter a whole number.'),
    guestsPerUnit: wholeNumber('Enter a whole number.'),
    rentedBy: rentedBySchema,
    hourlyPrice: money(false),
    dailyPrice: money(false),
    minHours: optionalWhole('Enter whole hours.'),
    minDays: optionalWhole('Enter whole days.'),
    depositPercent: depositField(),
    place: z.string(),
    heldAtPickup: z.string(),
    opensAt: timeInput(),
    /** "00:00" closes at midnight. */
    closesAt: timeInput().transform((minute) => (minute === 0 ? 1440 : minute)),
  })
  .superRefine((v, ctx) => {
    const byHour = v.rentedBy !== 'DAY';
    const byDay = v.rentedBy !== 'HOUR';
    if (byHour && v.hourlyPrice === null) {
      ctx.addIssue({ code: 'custom', path: ['hourlyPrice'], message: 'Enter the price per hour.' });
    }
    if (byHour && v.minHours === null) {
      ctx.addIssue({ code: 'custom', path: ['minHours'], message: 'Enter the shortest rental.' });
    }
    if (byDay && v.dailyPrice === null) {
      ctx.addIssue({ code: 'custom', path: ['dailyPrice'], message: 'Enter the price per day.' });
    }
    if (byDay && v.minDays === null) {
      ctx.addIssue({ code: 'custom', path: ['minDays'], message: 'Enter the shortest rental.' });
    }
    if (!byHour || v.hourlyPrice === null || v.minHours === null) {
      if (v.closesAt <= v.opensAt) {
        ctx.addIssue({ code: 'custom', path: ['closesAt'], message: 'Close after it opens.' });
      }
      return;
    }
    for (const issue of rentalConfigIssues({
      hourlyPrice: v.hourlyPrice,
      dailyPrice: byDay ? v.dailyPrice : null,
      minHours: v.minHours,
      minDays: byDay ? v.minDays : null,
      opensAtMinute: v.opensAt,
      closesAtMinute: v.closesAt,
    })) {
      ctx.addIssue({ code: 'custom', path: [FORM_PATH[issue.path]], message: issue.message });
    }
  })
  .transform((v): CreateRentalRequest => ({
    name: v.name,
    description: v.description,
    itemCount: v.itemCount,
    guestsPerUnit: v.guestsPerUnit,
    hourlyPrice: v.rentedBy === 'DAY' ? null : v.hourlyPrice,
    minHours: v.rentedBy === 'DAY' ? null : v.minHours,
    dailyPrice: v.rentedBy === 'HOUR' ? null : v.dailyPrice,
    minDays: v.rentedBy === 'HOUR' ? null : v.minDays,
    depositPercent: v.depositPercent,
    place: v.place,
    heldAtPickup: v.heldAtPickup,
    opensAtMinute: v.opensAt,
    closesAtMinute: v.closesAt,
  }))
  .pipe(rentalFieldsSchema);
export type RentalFormValues = z.input<typeof rentalFormSchema>;
export type RentalFormOutput = z.output<typeof rentalFormSchema>;

/** A new rental's form (NewRental board): by the day, opens 07:00, closes 19:00. */
export const EMPTY_RENTAL_FORM: RentalFormValues = {
  name: '',
  description: '',
  itemCount: '',
  guestsPerUnit: '',
  rentedBy: 'DAY',
  hourlyPrice: '',
  dailyPrice: '',
  minHours: '1',
  minDays: '1',
  depositPercent: '',
  place: '',
  heldAtPickup: '',
  opensAt: '07:00',
  closesAt: '19:00',
};

/** A rental's saved settings as its form shows them. */
export function rentalToFormValues(service: Service): RentalFormValues {
  const rental = service.rental;
  if (service.kind !== 'RENTAL' || rental === null) {
    throw new Error('rentalToFormValues takes a rental.');
  }
  const byHour = rental.hourlyPrice !== null;
  const byDay = rental.dailyPrice !== null;
  return {
    name: service.name,
    description: service.description,
    itemCount: String(rental.itemCount),
    guestsPerUnit: String(rental.guestsPerUnit),
    rentedBy: byHour && byDay ? 'BOTH' : byHour ? 'HOUR' : 'DAY',
    hourlyPrice: formatMoneyInput(rental.hourlyPrice),
    dailyPrice: formatMoneyInput(rental.dailyPrice),
    minHours: rental.minHours === null ? '1' : String(rental.minHours),
    minDays: rental.minDays === null ? '1' : String(rental.minDays),
    depositPercent: service.depositPercent === null ? '' : String(service.depositPercent),
    place: rental.place,
    heldAtPickup: rental.heldAtPickup ?? '',
    opensAt: minuteToTimeInput(rental.opensAtMinute),
    closesAt: minuteToTimeInput(rental.closesAtMinute),
  };
}
