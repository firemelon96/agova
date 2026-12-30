import { z } from 'zod';
import { multiLineText, oneLineText } from './text';

// What a listing says about a room, a cottage or an entire house (ADR-0022 decision 13): only
// shown, never a rule. Bedrooms, amenities and house rules come from fixed lists, so every
// business uses the same words; the dashboard and the guest pages read their labels here. A value
// already saved must stay in its list.

export const PLACE_TYPES = ['HOUSE', 'COTTAGE', 'ROOM'] as const;
export const placeTypeSchema = z.enum(PLACE_TYPES);
export type PlaceType = z.infer<typeof placeTypeSchema>;

export const BED_TYPES = ['KING', 'QUEEN', 'DOUBLE', 'SINGLE', 'BUNK', 'SOFA'] as const;
export const bedTypeSchema = z.enum(BED_TYPES);
export type BedType = z.infer<typeof bedTypeSchema>;
/** "1 queen bed", "2 queen beds". */
export const BED_LABELS: Record<BedType, string> = {
  KING: 'king bed',
  QUEEN: 'queen bed',
  DOUBLE: 'double bed',
  SINGLE: 'single bed',
  BUNK: 'bunk bed',
  SOFA: 'sofa bed',
};

/** Ticked amenities, in the groups they are shown in. */
export const AMENITY_GROUPS = [
  {
    label: 'Essentials',
    amenities: [
      ['WIFI', 'Wi-Fi'],
      ['AIR_CONDITIONING', 'Air-conditioning'],
      ['HOT_WATER', 'Hot water'],
      ['TOWELS_LINEN', 'Towels and linen'],
      ['DRINKING_WATER', 'Drinking water'],
      ['GENERATOR', 'Generator'],
    ],
  },
  {
    label: 'Kitchen',
    amenities: [
      ['KITCHEN', 'Kitchen'],
      ['FRIDGE', 'Fridge'],
      ['RICE_COOKER', 'Rice cooker'],
      ['MICROWAVE', 'Microwave'],
      ['COFFEE_MAKER', 'Coffee maker'],
    ],
  },
  {
    label: 'Outside',
    amenities: [
      ['POOL', 'Pool'],
      ['FREE_PARKING', 'Free parking'],
      ['GRILL', 'Grill'],
      ['GARDEN', 'Garden'],
      ['BEACHFRONT', 'Beachfront'],
    ],
  },
  {
    label: 'Good to have',
    amenities: [
      ['TV', 'TV'],
      ['WASHING_MACHINE', 'Washing machine'],
      ['WORK_DESK', 'Work desk'],
      ['CRIB', 'Crib'],
      ['FIRST_AID_KIT', 'First-aid kit'],
    ],
  },
] as const;
export type Amenity = (typeof AMENITY_GROUPS)[number]['amenities'][number][0];
const AMENITIES = AMENITY_GROUPS.flatMap((g) => g.amenities.map(([id]): Amenity => id));
export const amenitySchema = z.enum(AMENITIES);

export const smokingRuleSchema = z.enum(['NO', 'OUTSIDE', 'YES']);
/** Pets, and parties and events. */
export const askRuleSchema = z.enum(['NO', 'ASK', 'YES']);
export const quietHoursSchema = z.enum([
  '21:00-06:00',
  '22:00-06:00',
  '22:00-07:00',
  '23:00-07:00',
]);

export const BEDROOMS_MAX = 20;
export const BEDS_OF_A_TYPE_MAX = 20;
export const BATHROOMS_MAX = 50;
export const FLOOR_AREA_MAX = 10_000;
export const OTHER_AMENITIES_MAX = 20;
export const OTHER_AMENITY_MAX_LENGTH = 60;
export const OTHER_RULES_MAX_LENGTH = 1000;

const noRepeats = <T>(values: readonly T[]) => new Set(values).size === values.length;

export const bedroomSchema = z.object({
  beds: z
    .array(z.object({ type: bedTypeSchema, count: z.int().min(1).max(BEDS_OF_A_TYPE_MAX) }))
    .min(1, 'Add a bed.')
    .refine((beds) => noRepeats(beds.map((b) => b.type)), 'List each kind of bed once.'),
  ownBathroom: z.boolean(),
});
export type Bedroom = z.infer<typeof bedroomSchema>;

export const listingDetailsSchema = z.object({
  placeType: placeTypeSchema,
  /** In order: the first is "Bedroom 1". */
  bedrooms: z.array(bedroomSchema).max(BEDROOMS_MAX, `Use at most ${BEDROOMS_MAX} bedrooms.`),
  /** Null: not said. */
  bathrooms: z
    .int('Enter a whole number.')
    .min(0, 'Use zero or more.')
    .max(BATHROOMS_MAX, `Use at most ${BATHROOMS_MAX}.`)
    .nullable(),
  /** In square metres; null: not said. */
  floorArea: z
    .int('Enter whole square metres.')
    .min(1, 'Use at least 1.')
    .max(FLOOR_AREA_MAX, `Use at most ${FLOOR_AREA_MAX}.`)
    .nullable(),
  amenities: z.array(amenitySchema).refine(noRepeats, 'Tick each amenity once.'),
  otherAmenities: z
    .array(oneLineText(OTHER_AMENITY_MAX_LENGTH).min(1, 'Leave out empty amenities.'))
    .max(OTHER_AMENITIES_MAX, `Use at most ${OTHER_AMENITIES_MAX}.`),
  /** A rule that is null is not said to guests: nothing is assumed for the business. */
  houseRules: z.object({
    smoking: smokingRuleSchema.nullable(),
    pets: askRuleSchema.nullable(),
    parties: askRuleSchema.nullable(),
    quietHours: quietHoursSchema.nullable(),
    other: multiLineText(OTHER_RULES_MAX_LENGTH),
  }),
});
export type ListingDetails = z.infer<typeof listingDetailsSchema>;

/** A new listing: a room, with nothing said about it yet. */
export const EMPTY_LISTING_DETAILS: ListingDetails = {
  placeType: 'ROOM',
  bedrooms: [],
  bathrooms: null,
  floorArea: null,
  amenities: [],
  otherAmenities: [],
  houseRules: { smoking: null, pets: null, parties: null, quietHours: null, other: '' },
};

export const seasonIdSchema = z.uuid();

/** A different nightly price for some nights (ADR-0022 decision 6). The name is for the team. */
export const serviceSeasonSchema = z.object({
  id: seasonIdSchema,
  name: z.string(),
  /** Local dates, both nights at this price. */
  firstNight: z.iso.date(),
  lastNight: z.iso.date(),
  nightlyPrice: z.int(),
});
export type ServiceSeason = z.infer<typeof serviceSeasonSchema>;

/** A room type of an entire house, as the house's page lists it (board HouseService). */
export const houseRoomSchema = z.object({
  serviceId: z.uuid(),
  name: z.string(),
  status: z.enum(['DRAFT', 'PUBLISHED', 'ARCHIVED']),
  roomCount: z.int(),
  adultsIncluded: z.int(),
  guestsPerRoom: z.int(),
  nightlyPrice: z.int(),
});
export type HouseRoom = z.infer<typeof houseRoomSchema>;

/**
 * A room type's or a house's settings (ADR-0022 decision 3). Times are minutes after local
 * midnight in the organization's timezone, on the half hour.
 */
export const accommodationSettingsSchema = z.object({
  /** How many rooms like it. */
  roomCount: z.int(),
  /** The most guests in each, children included. */
  guestsPerRoom: z.int(),
  /** Adults in the price of each room. */
  adultsIncluded: z.int(),
  /** For each adult above those, per night. */
  extraAdultFee: z.int(),
  /** On nights with no season price. */
  nightlyPrice: z.int(),
  minNights: z.int(),
  checkInMinute: z.int(),
  checkOutMinute: z.int(),
  place: z.string(),
  /** Days before check-in a deposit is returned in full; null when none is asked. */
  refundDays: z.int().nullable(),
  details: listingDetailsSchema,
  /** By first night. */
  seasons: z.array(serviceSeasonSchema),
  /** The entire house this room type is part of (decision 14); null when it is in none. */
  house: z.object({ serviceId: z.uuid(), name: z.string() }).nullable(),
  /** The room types this house is made of, by name; empty when it is booked only whole. */
  houseRooms: z.array(houseRoomSchema),
});
export type AccommodationSettings = z.infer<typeof accommodationSettingsSchema>;
