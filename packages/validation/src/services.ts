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
/**
 * The services, drafts and published, a new business may have (owner decision 2026-12-27). The
 * public plans state it. Keep the default of organization.serviceLimit the same.
 */
export const SERVICE_LIMIT_DEFAULT = 50;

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

// Tours (ADR-0014). Every service is a tour for now: a DAY tour (minutes) or a PACKAGE tour
// (days and nights, an itinerary and what it includes), sold to joiners, private groups or both.

/**
 * A tour, a one-way transfer on trips staff schedule (ADR-0020), a rental of items for a period
 * (ADR-0021), or accommodation: a room type or an entire house by the night (ADR-0022).
 */
export const serviceKindSchema = z.enum(['TOUR', 'TRANSFER', 'RENTAL', 'ACCOMMODATION']);
export type ServiceKind = z.infer<typeof serviceKindSchema>;

/**
 * The kinds the service form and the services API make and edit. A rental (ADR-0021) has its
 * own settings and gets its own form; until then rentals are not made or edited here.
 */
export const departureServiceKindSchema = z.enum(['TOUR', 'TRANSFER']);
export type DepartureServiceKind = z.infer<typeof departureServiceKindSchema>;

/**
 * A kind that runs on departures (tours and transfers). A rental or accommodation never has a
 * departure: its bookings hold items or rooms over a period (ADR-0021, ADR-0022). Reaching one in
 * departure code is a bug, so this throws rather than guess.
 */
export function departureKind(kind: ServiceKind): DepartureServiceKind {
  if (kind === 'RENTAL') throw new Error('A rental has no departures (ADR-0021).');
  if (kind === 'ACCOMMODATION') throw new Error('Accommodation has no departures (ADR-0022).');
  return kind;
}

/** The service with its kind narrowed to one that runs on departures (see departureKind). */
export function withDepartureKind<T extends { kind: ServiceKind }>(
  service: T,
): Omit<T, 'kind'> & { kind: DepartureServiceKind } {
  return { ...service, kind: departureKind(service.kind) };
}

export const tourTypeSchema = z.enum(['DAY', 'PACKAGE']);
export type TourType = z.infer<typeof tourTypeSchema>;

export const PACKAGE_DAYS_MIN = 2;
export const PACKAGE_DAYS_MAX = 30;
export const DEPARTURE_PERIODS_MAX = 6;
export const PERIOD_NAME_MAX_LENGTH = 40;
export const ITINERARY_TITLE_MAX_LENGTH = 120;
export const ITINERARY_DESCRIPTION_MAX_LENGTH = 2000;
export const ITINERARY_ITEMS_MAX = 20;
export const ITINERARY_ITEM_MAX_LENGTH = 120;
export const INCLUSIONS_MAX = 30;
export const INCLUSION_MAX_LENGTH = 200;
/** Minutes in a package day: a package's minutes are its days times this (ADR-0014). */
export const MINUTES_PER_DAY = 1440;
/** A transfer's start or end: a town, port or airport (ADR-0020). */
export const ROUTE_PLACE_MAX_LENGTH = 100;

/** A named start time departures are scheduled at, in the organization's timezone. */
export const departurePeriodSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Enter the period name.')
    .max(PERIOD_NAME_MAX_LENGTH, `Use at most ${PERIOD_NAME_MAX_LENGTH} characters.`)
    .refine(isOneLine, NO_LINE_BREAKS),
  startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a 24-hour time such as 08:00.'),
});
export type DeparturePeriod = z.infer<typeof departurePeriodSchema>;

export const PRIVATE_TIERS_MAX = 10;

/** A private rate by group size: a group of up to `upTo` guests pays `amount` in all. */
export const privateTierSchema = z.object({
  upTo: z
    .int('Enter a whole number of guests.')
    .min(1, 'Use at least 1 guest.')
    .max(CAPACITY_MAX, `Use at most ${CAPACITY_MAX} guests.`),
  amount: moneySchema,
});
export type PrivateTier = z.infer<typeof privateTierSchema>;

/**
 * Private rates by group size (ADR-0014, owner decision 2026-12-18), smallest group first, each
 * for more guests than the one before: "up to 2 guests ₱2,000, up to 4 guests ₱3,500".
 */
export const privateTiersSchema = z
  .array(privateTierSchema)
  .max(PRIVATE_TIERS_MAX, `Use at most ${PRIVATE_TIERS_MAX} rates.`)
  .refine(
    (tiers) => tiers.every((tier, i) => i === 0 || tier.upTo > (tiers[i - 1]?.upTo ?? 0)),
    'List the rates from the smallest group up, each for more guests than the one before.',
  );

/** Whether a tour offers private trips: one private price, or rates by group size. */
export function hasPrivateOption(service: {
  privatePrice: number | null;
  privateTiers: readonly PrivateTier[];
}): boolean {
  return service.privatePrice !== null || service.privateTiers.length > 0;
}

/**
 * The rate a private group of `guests` (adults and children; infants don't count) pays: the
 * first that fits. Undefined when the group is larger than the last rate.
 */
export function privateTierFor(
  tiers: readonly PrivateTier[],
  guests: number,
): PrivateTier | undefined {
  return tiers.find((tier) => guests <= tier.upTo);
}

/** The lowest private price a tour asks for, or null with no private option. */
export function lowestPrivatePrice(service: {
  privatePrice: number | null;
  privateTiers: readonly PrivateTier[];
}): number | null {
  if (service.privatePrice !== null) return service.privatePrice;
  if (service.privateTiers.length === 0) return null;
  return Math.min(...service.privateTiers.map((tier) => tier.amount));
}

const itineraryItems = z
  .array(oneLineText(ITINERARY_ITEM_MAX_LENGTH).pipe(z.string().min(1, 'Remove empty items.')))
  .max(ITINERARY_ITEMS_MAX, `Use at most ${ITINERARY_ITEMS_MAX} items.`);

/** One day of a package's plan. */
export const itineraryDaySchema = z.object({
  day: z.int('Enter a whole day number.').min(1, 'Days start at 1.').max(PACKAGE_DAYS_MAX),
  title: oneLineText(ITINERARY_TITLE_MAX_LENGTH).pipe(
    z.string().min(1, 'Enter a title for the day.'),
  ),
  description: multiLineText(ITINERARY_DESCRIPTION_MAX_LENGTH).default(''),
  activities: itineraryItems.default([]),
  destinations: itineraryItems.default([]),
});
export type ItineraryDay = z.infer<typeof itineraryDaySchema>;

export const inclusionCategorySchema = z.enum([
  'ACCOMMODATION',
  'TRANSFER',
  'MEAL',
  'ACTIVITY',
  'OTHER',
]);
export type InclusionCategory = z.infer<typeof inclusionCategorySchema>;

/** Something a package includes. Information for guests, not a booking (ADR-0014). */
export const inclusionSchema = z.object({
  category: inclusionCategorySchema,
  description: oneLineText(INCLUSION_MAX_LENGTH).pipe(
    z.string().min(1, 'Describe what is included.'),
  ),
});
export type Inclusion = z.infer<typeof inclusionSchema>;

/** The fields the tour rules read, as a service stores them or a request leaves them. */
export interface TourConfig {
  kind: ServiceKind;
  /** A transfer's route (ADR-0020); null on a tour. */
  routeFrom: string | null;
  routeTo: string | null;
  tourType: TourType;
  durationMinutes: number | null;
  durationDays: number | null;
  durationNights: number | null;
  joinerEnabled: boolean;
  adultPrice: number | null;
  childPrice: number | null;
  infantPrice: number | null;
  privatePrice: number | null;
  privateTiers: readonly PrivateTier[];
  departurePeriods: readonly DeparturePeriod[];
  itinerary: readonly ItineraryDay[];
  inclusions: readonly Inclusion[];
}

export interface TourIssue {
  path: keyof TourConfig;
  message: string;
}

/**
 * Rules across a tour's fields (ADR-0014), for a new service or a service with changes applied:
 * - a day tour has minutes and no days, nights, itinerary or inclusions;
 * - a package has 2-30 days and as many nights or one fewer, and an itinerary within its days,
 *   one entry per day; its minutes are derived and not read here;
 * - it offers joiners, a private option, or both; joiners need an adult price, and a private-only
 *   tour has no per-person prices (it takes every age);
 * - a private option is one price for the group or rates by group size, not both;
 * - departure periods have different names and start times;
 * - a transfer has both ends of its route and is never a package; it has no departure periods,
 *   since staff schedule its trips, and a tour has no route (ADR-0020).
 */
export function tourConfigIssues(c: TourConfig): TourIssue[] {
  const issues: TourIssue[] = [];
  if (c.kind === 'TRANSFER') {
    if (c.routeFrom === null) {
      issues.push({ path: 'routeFrom', message: 'Enter where the transfer starts.' });
    }
    if (c.routeTo === null) {
      issues.push({ path: 'routeTo', message: 'Enter where the transfer ends.' });
    }
    if (c.tourType !== 'DAY') {
      issues.push({ path: 'tourType', message: 'A transfer is not a package tour.' });
    }
    if (c.departurePeriods.length > 0) {
      issues.push({
        path: 'departurePeriods',
        message: 'A transfer runs on the trips you schedule, not on departure periods.',
      });
    }
  } else if (c.routeFrom !== null || c.routeTo !== null) {
    issues.push({ path: 'routeFrom', message: 'Only a transfer has a route.' });
  }
  if (c.tourType === 'DAY') {
    if (c.durationMinutes === null)
      issues.push({ path: 'durationMinutes', message: 'Enter the duration.' });
    if (c.durationDays !== null || c.durationNights !== null) {
      issues.push({ path: 'durationDays', message: 'A day tour has no days and nights.' });
    }
    if (c.itinerary.length > 0) {
      issues.push({ path: 'itinerary', message: 'A day tour has no day-by-day itinerary.' });
    }
    if (c.inclusions.length > 0) {
      issues.push({ path: 'inclusions', message: 'Only package tours list what is included.' });
    }
  } else if (c.durationDays === null) {
    issues.push({ path: 'durationDays', message: 'Enter the number of days.' });
  } else if (c.durationDays < PACKAGE_DAYS_MIN || c.durationDays > PACKAGE_DAYS_MAX) {
    issues.push({
      path: 'durationDays',
      message: `A package lasts ${PACKAGE_DAYS_MIN} to ${PACKAGE_DAYS_MAX} days.`,
    });
  } else {
    const days = c.durationDays;
    if (c.durationNights === null || (c.durationNights !== days && c.durationNights !== days - 1)) {
      issues.push({
        path: 'durationNights',
        message: `A ${days}-day package has ${days - 1} or ${days} nights.`,
      });
    }
    const seen = new Set<number>();
    for (const entry of c.itinerary) {
      if (entry.day > days) {
        issues.push({
          path: 'itinerary',
          message: `Day ${entry.day} is past the package's ${days} days.`,
        });
        break;
      }
      if (seen.has(entry.day)) {
        issues.push({ path: 'itinerary', message: `Day ${entry.day} is listed twice.` });
        break;
      }
      seen.add(entry.day);
    }
  }
  if (c.privatePrice !== null && c.privateTiers.length > 0) {
    issues.push({
      path: 'privateTiers',
      message: 'Use one private price or rates by group size, not both.',
    });
  }
  if (!c.joinerEnabled && !hasPrivateOption(c)) {
    issues.push({ path: 'joinerEnabled', message: 'Offer joiners, a private option, or both.' });
  }
  if (c.joinerEnabled && c.adultPrice === null) {
    issues.push({ path: 'adultPrice', message: 'Enter the adult price.' });
  }
  if (
    !c.joinerEnabled &&
    (c.adultPrice !== null || c.childPrice !== null || c.infantPrice !== null)
  ) {
    issues.push({
      path: 'adultPrice',
      message: 'A private-only tour has no per-person prices: remove them.',
    });
  }
  const names = new Set<string>();
  const times = new Set<string>();
  for (const period of c.departurePeriods) {
    const name = period.name.toLowerCase();
    if (names.has(name)) {
      issues.push({ path: 'departurePeriods', message: `"${period.name}" is listed twice.` });
      break;
    }
    if (times.has(period.startTime)) {
      issues.push({
        path: 'departurePeriods',
        message: `Two periods start at ${period.startTime}. Give each its own time.`,
      });
      break;
    }
    names.add(name);
    times.add(period.startTime);
  }
  return issues;
}

/** The minutes a tour stores: a day tour's own, or a package's days in minutes (ADR-0014). */
export function storedDurationMinutes(
  c: Pick<TourConfig, 'tourType' | 'durationMinutes' | 'durationDays'>,
): number | null {
  return c.tourType === 'PACKAGE'
    ? c.durationDays === null
      ? null
      : c.durationDays * MINUTES_PER_DAY
    : c.durationMinutes;
}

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

/** ISO days of the week, 1 (Monday) to 7 (Sunday). */
export const ALL_WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;
export const isoWeekdaySchema = z.int().min(1).max(7);

/**
 * The days of the week a tour runs (ADR-0015): its open dates are every date on these days that
 * is not closed. Deduplicated and sorted; at least one.
 */
export const operatingWeekdaysSchema = z
  .array(isoWeekdaySchema)
  .transform((days) => [...new Set(days)].sort((a, b) => a - b))
  .refine((days) => days.length > 0, 'Pick at least one day the tour runs.');

/** One end of a transfer's route: one line, 1-100 characters. */
export const routePlaceSchema = oneLineText(ROUTE_PLACE_MAX_LENGTH).min(1, 'Enter a place.');

const serviceFields = {
  name: serviceNameSchema,
  /** Chosen when the service is made; it cannot change once it has bookings (ADR-0020). */
  kind: departureServiceKindSchema,
  /** A transfer's route; null on a tour (ADR-0020). */
  routeFrom: routePlaceSchema.nullable(),
  routeTo: routePlaceSchema.nullable(),
  description: serviceDescriptionSchema,
  confirmationMode: confirmationModeSchema,
  tourType: tourTypeSchema,
  /** A day tour's duration. Not read for a package, whose minutes come from its days. */
  durationMinutes: z
    .int('Enter whole minutes.')
    .min(1, 'Use at least 1 minute.')
    .max(SERVICE_DURATION_MAX_MINUTES, 'Use at most 7 days.')
    .nullable(),
  /** A package's days and nights; null for a day tour. */
  durationDays: z
    .int('Enter whole days.')
    .min(1, 'Use at least 1 day.')
    .max(PACKAGE_DAYS_MAX)
    .nullable(),
  durationNights: z
    .int('Enter whole nights.')
    .min(0, 'Use zero or more.')
    .max(PACKAGE_DAYS_MAX)
    .nullable(),
  /** Joiners share a departure's seats. False: a private-only tour. */
  joinerEnabled: z.boolean(),
  defaultCapacity: z
    .int('Enter a whole number.')
    .min(1, 'Use at least 1 seat.')
    .max(CAPACITY_MAX, `Use at most ${CAPACITY_MAX} seats.`),
  /** Null only on a private-only tour. */
  adultPrice: moneySchema.nullable(),
  /** Null: a tour with joiners does not take children (a private-only tour takes every age). */
  childPrice: moneySchema.nullable(),
  /** Null: a tour with joiners does not take infants. */
  infantPrice: moneySchema.nullable(),
  /** Null: no single private price. Otherwise one group's price for every seat of a departure. */
  privatePrice: moneySchema.nullable(),
  /** Private rates by group size, in place of a single private price. Empty: none. */
  privateTiers: privateTiersSchema,
  /**
   * Null: no deposit. Otherwise the share of the price (not fees paid on the day) guests pay
   * online when booking, rounded up (ADR-0005). Needs a connected PayMongo account.
   */
  depositPercent: depositPercentSchema,
  departurePeriods: z
    .array(departurePeriodSchema)
    .max(DEPARTURE_PERIODS_MAX, `Use at most ${DEPARTURE_PERIODS_MAX} departure periods.`),
  /** A package's plan, in day order. */
  itinerary: z
    .array(itineraryDaySchema)
    .max(PACKAGE_DAYS_MAX)
    .transform((days) => [...days].sort((a, b) => a.day - b.day)),
  inclusions: z.array(inclusionSchema).max(INCLUSIONS_MAX, `Use at most ${INCLUSIONS_MAX} items.`),
  operatingWeekdays: operatingWeekdaysSchema,
};

/** POST /api/v1/organizations/:organizationId/services */
export const createServiceRequestSchema = z
  .object({
    ...serviceFields,
    description: serviceFields.description.default(''),
    kind: serviceFields.kind.default('TOUR'),
    routeFrom: serviceFields.routeFrom.default(null),
    routeTo: serviceFields.routeTo.default(null),
    confirmationMode: serviceFields.confirmationMode.default('INSTANT'),
    tourType: serviceFields.tourType.default('DAY'),
    durationMinutes: serviceFields.durationMinutes.default(null),
    durationDays: serviceFields.durationDays.default(null),
    durationNights: serviceFields.durationNights.default(null),
    joinerEnabled: serviceFields.joinerEnabled.default(true),
    adultPrice: serviceFields.adultPrice.default(null),
    childPrice: serviceFields.childPrice.default(null),
    infantPrice: serviceFields.infantPrice.default(null),
    privatePrice: serviceFields.privatePrice.default(null),
    privateTiers: serviceFields.privateTiers.default([]),
    depositPercent: serviceFields.depositPercent.default(null),
    departurePeriods: serviceFields.departurePeriods.default([]),
    itinerary: serviceFields.itinerary.default([]),
    inclusions: serviceFields.inclusions.default([]),
    operatingWeekdays: serviceFields.operatingWeekdays.default([...ALL_WEEKDAYS]),
  })
  .superRefine((value, ctx) => {
    for (const issue of tourConfigIssues(value)) {
      ctx.addIssue({ code: 'custom', path: [issue.path], message: issue.message });
    }
  });
export type CreateServiceRequest = z.input<typeof createServiceRequestSchema>;

/**
 * PATCH /api/v1/organizations/:organizationId/services/:serviceId: only the fields given change.
 * The tour rules (`tourConfigIssues`) are checked by the API on the service with them applied.
 */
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

/**
 * A rental's settings (ADR-0021 decision 5); null on tours and transfers. Times are minutes after
 * local midnight in the organization's timezone, on the half hour.
 */
export const rentalSettingsSchema = z.object({
  /** How many items it has. */
  itemCount: z.int(),
  /** Guests per item. */
  guestsPerUnit: z.int(),
  /** Null: not rented by the hour; likewise by the day. */
  hourlyPrice: z.int().nullable(),
  dailyPrice: z.int().nullable(),
  minHours: z.int().nullable(),
  minDays: z.int().nullable(),
  opensAtMinute: z.int(),
  closesAtMinute: z.int(),
  /** Where guests pick up and bring back the items. */
  place: z.string(),
  /** What staff hold at pick-up, shown to guests and on bookings; never tracked (decision 2). */
  heldAtPickup: z.string().nullable(),
});
export type RentalSettings = z.infer<typeof rentalSettingsSchema>;

export const serviceSchema = z.object({
  id: serviceIdSchema,
  name: z.string(),
  description: z.string(),
  status: serviceStatusSchema,
  confirmationMode: confirmationModeSchema,
  kind: serviceKindSchema,
  /** A transfer's route (ADR-0020); null on a tour. */
  routeFrom: z.string().nullable(),
  routeTo: z.string().nullable(),
  tourType: tourTypeSchema,
  /** A day tour's or a transfer's minutes, or a package's days in minutes. */
  durationMinutes: z.int(),
  durationDays: z.int().nullable(),
  durationNights: z.int().nullable(),
  joinerEnabled: z.boolean(),
  defaultCapacity: z.int(),
  adultPrice: z.int().nullable(),
  childPrice: z.int().nullable(),
  infantPrice: z.int().nullable(),
  privatePrice: z.int().nullable(),
  privateTiers: z.array(privateTierSchema),
  depositPercent: z.int().nullable(),
  departurePeriods: z.array(departurePeriodSchema),
  itinerary: z.array(itineraryDaySchema),
  inclusions: z.array(inclusionSchema),
  operatingWeekdays: z.array(isoWeekdaySchema),
  fees: z.array(serviceFeeSchema),
  rental: rentalSettingsSchema.nullable(),
  createdAt: z.iso.datetime({ offset: true }),
  updatedAt: z.iso.datetime({ offset: true }),
});
export type Service = z.infer<typeof serviceSchema>;

/** GET .../services: every service of the organization, archived ones included, by name. */
export const servicesResponseSchema = z.object({
  services: z.array(serviceSchema),
  /**
   * How many drafts and published services the business may have; archived ones do not count.
   * Set per business by the Kumpas team (org:set-service-limit).
   */
  serviceLimit: z.int().min(0).max(SERVICES_PER_ORGANIZATION_MAX),
  /**
   * For each transfer with upcoming scheduled trips, the local date of its last one (Services by
   * type board: "Trips through 31 Jan 2027"). Transfers without one are left out.
   */
  tripsThrough: z.record(serviceIdSchema, z.iso.date()),
});
export type ServicesResponse = z.infer<typeof servicesResponseSchema>;

/** GET, POST (201), PATCH .../services/:serviceId, publish, archive, PUT .../fees. */
export const serviceResponseSchema = z.object({ service: serviceSchema });
export type ServiceResponse = z.infer<typeof serviceResponseSchema>;
