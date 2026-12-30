import { z } from 'zod';
import {
  accommodationFieldsSchema,
  accommodationIssues,
  seasonRequestSchema,
  type AccommodationConfig,
  type CreateAccommodationRequest,
  type SeasonRequest,
} from './accommodation';
import {
  depositField,
  formatMoneyInput,
  minuteToTimeInput,
  money,
  optionalWhole,
  timeInput,
  wholeNumber,
} from './form-fields';
import {
  askRuleSchema,
  EMPTY_LISTING_DETAILS,
  listingDetailsSchema,
  quietHoursSchema,
  smokingRuleSchema,
  type ServiceSeason,
} from './listing-details';
import type { Service } from './services';

// The accommodation forms (ADR-0022; NewStay, StayService, HouseService and StaySeason boards).
// Prices are typed in pesos and times as HH:MM; the output is the body of the API's requests.

const details = listingDetailsSchema.shape;

/** A rule nobody picked yet is '': it is not said to guests. */
const rule = <T extends z.ZodType<string>>(values: T) =>
  z
    .union([values, z.literal('')])
    .transform((value) => (value === '' ? null : (value as z.output<T>)));

/** "Karaoke until 21:00, Board games": separated by commas, empty ones and repeats dropped. */
const otherAmenitiesField = z.string().transform((text, ctx) => {
  const items = [...new Set(text.split(',').map((item) => item.trim()))].filter((i) => i !== '');
  const parsed = details.otherAmenities.safeParse(items);
  if (parsed.success) return parsed.data;
  // On the field itself: the form shows one text, not a list.
  ctx.addIssue({ code: 'custom', message: parsed.error.issues[0]?.message ?? 'Check this text.' });
  return z.NEVER;
});

const FORM_PATH: Record<keyof AccommodationConfig, string> = {
  guestsPerRoom: 'guestsPerRoom',
  adultsIncluded: 'adultsIncluded',
  checkInMinute: 'checkIn',
  checkOutMinute: 'checkOut',
  depositPercent: 'depositPercent',
  refundDays: 'refundDays',
};

export const accommodationFormSchema = z
  .object({
    name: z.string(),
    description: z.string(),
    roomCount: wholeNumber('Enter a whole number.'),
    checkIn: timeInput(),
    checkOut: timeInput(),
    place: z.string(),
    // Required: never null; the transform only narrows the type.
    nightlyPrice: money(true).transform((amount) => amount ?? 0),
    minNights: wholeNumber('Enter whole nights.'),
    depositPercent: depositField(),
    /** Asked only with a deposit. */
    refundDays: optionalWhole('Enter whole days.'),
    adultsIncluded: wholeNumber('Enter a whole number.'),
    guestsPerRoom: wholeNumber('Enter a whole number.'),
    /** Empty: extra adults pay nothing more. */
    extraAdultFee: money(false).transform((amount) => amount ?? 0),
    placeType: details.placeType,
    bedrooms: details.bedrooms,
    bathrooms: optionalWhole('Enter a whole number.').pipe(details.bathrooms),
    floorArea: optionalWhole('Enter whole square metres.').pipe(details.floorArea),
    amenities: details.amenities,
    otherAmenities: otherAmenitiesField,
    smoking: rule(smokingRuleSchema),
    pets: rule(askRuleSchema),
    parties: rule(askRuleSchema),
    /** 'NONE': no quiet hours. */
    quietHours: z
      .union([quietHoursSchema, z.literal('NONE')])
      .transform((value) => (value === 'NONE' ? null : value)),
    otherRules: details.houseRules.shape.other,
  })
  .superRefine((v, ctx) => {
    for (const issue of accommodationIssues({
      ...v,
      checkInMinute: v.checkIn,
      checkOutMinute: v.checkOut,
    })) {
      ctx.addIssue({ code: 'custom', path: [FORM_PATH[issue.path]], message: issue.message });
    }
  })
  .transform((v): CreateAccommodationRequest => ({
    name: v.name,
    description: v.description,
    roomCount: v.roomCount,
    guestsPerRoom: v.guestsPerRoom,
    adultsIncluded: v.adultsIncluded,
    extraAdultFee: v.extraAdultFee,
    nightlyPrice: v.nightlyPrice,
    minNights: v.minNights,
    checkInMinute: v.checkIn,
    checkOutMinute: v.checkOut,
    place: v.place,
    depositPercent: v.depositPercent,
    refundDays: v.depositPercent === null ? null : v.refundDays,
    details: {
      placeType: v.placeType,
      bedrooms: v.bedrooms,
      bathrooms: v.bathrooms,
      floorArea: v.floorArea,
      amenities: v.amenities,
      otherAmenities: v.otherAmenities,
      houseRules: {
        smoking: v.smoking,
        pets: v.pets,
        parties: v.parties,
        quietHours: v.quietHours,
        other: v.otherRules,
      },
    },
  }))
  .pipe(accommodationFieldsSchema);
export type AccommodationFormValues = z.input<typeof accommodationFormSchema>;
export type AccommodationFormOutput = z.output<typeof accommodationFormSchema>;

/**
 * A new room type (NewStay board): check-in from 14:00, check-out by 11:00, one night at least,
 * and the usual deposit, half, returned in full up to 14 days before (decision 10).
 */
export const EMPTY_ACCOMMODATION_FORM: AccommodationFormValues = {
  name: '',
  description: '',
  roomCount: '',
  checkIn: '14:00',
  checkOut: '11:00',
  place: '',
  nightlyPrice: '',
  minNights: '1',
  depositPercent: '50',
  refundDays: '14',
  adultsIncluded: '',
  guestsPerRoom: '',
  extraAdultFee: '',
  placeType: EMPTY_LISTING_DETAILS.placeType,
  bedrooms: [],
  bathrooms: '',
  floorArea: '',
  amenities: [],
  otherAmenities: '',
  smoking: '',
  pets: '',
  parties: '',
  quietHours: 'NONE',
  otherRules: '',
};

const text = (value: number | null) => (value === null ? '' : String(value));

/** Accommodation's saved settings as its form shows them. */
export function accommodationToFormValues(service: Service): AccommodationFormValues {
  const a = service.accommodation;
  if (service.kind !== 'ACCOMMODATION' || a === null) {
    throw new Error('accommodationToFormValues takes accommodation.');
  }
  const { houseRules, ...d } = a.details;
  return {
    name: service.name,
    description: service.description,
    roomCount: String(a.roomCount),
    checkIn: minuteToTimeInput(a.checkInMinute),
    checkOut: minuteToTimeInput(a.checkOutMinute),
    place: a.place,
    nightlyPrice: formatMoneyInput(a.nightlyPrice),
    minNights: String(a.minNights),
    depositPercent: text(service.depositPercent),
    refundDays: a.refundDays === null ? EMPTY_ACCOMMODATION_FORM.refundDays : text(a.refundDays),
    adultsIncluded: String(a.adultsIncluded),
    guestsPerRoom: String(a.guestsPerRoom),
    extraAdultFee: a.extraAdultFee === 0 ? '' : formatMoneyInput(a.extraAdultFee),
    placeType: d.placeType,
    bedrooms: d.bedrooms,
    bathrooms: text(d.bathrooms),
    floorArea: text(d.floorArea),
    amenities: d.amenities,
    otherAmenities: d.otherAmenities.join(', '),
    smoking: houseRules.smoking ?? '',
    pets: houseRules.pets ?? '',
    parties: houseRules.parties ?? '',
    quietHours: houseRules.quietHours ?? 'NONE',
    otherRules: houseRules.other,
  };
}

/** The season dialog (StaySeason board). */
export const seasonFormSchema = z
  .object({
    name: z.string(),
    firstNight: z.string().min(1, 'Pick the first night.'),
    lastNight: z.string().min(1, 'Pick the last night.'),
    nightlyPrice: money(true).transform((amount) => amount ?? 0),
  })
  .transform((v): SeasonRequest => v)
  .pipe(seasonRequestSchema);
export type SeasonFormValues = z.input<typeof seasonFormSchema>;
export type SeasonFormOutput = z.output<typeof seasonFormSchema>;

export const EMPTY_SEASON_FORM: SeasonFormValues = {
  name: '',
  firstNight: '',
  lastNight: '',
  nightlyPrice: '',
};

export function seasonToFormValues(season: ServiceSeason): SeasonFormValues {
  return {
    name: season.name,
    firstNight: season.firstNight,
    lastNight: season.lastNight,
    nightlyPrice: formatMoneyInput(season.nightlyPrice),
  };
}
