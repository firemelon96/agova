import { describe, expect, it } from 'vitest';
import {
  accommodationFormSchema,
  accommodationToFormValues,
  createAccommodationRequestSchema,
  EMPTY_ACCOMMODATION_FORM,
  EMPTY_LISTING_DETAILS,
  listingDetailsSchema,
  seasonFormSchema,
  seasonNights,
  seasonToFormValues,
  type AccommodationFormValues,
  type SeasonFormValues,
  type Service,
} from '../src';

// The accommodation forms (ADR-0022; NewStay, StayService, HouseService and StaySeason boards).

const garden: AccommodationFormValues = {
  ...EMPTY_ACCOMMODATION_FORM,
  name: 'Garden room',
  roomCount: '2',
  place: 'Corong-Corong, El Nido',
  nightlyPrice: '3,000.00',
  adultsIncluded: '2',
  guestsPerRoom: '3',
  extraAdultFee: '500',
};

const palmHouse: AccommodationFormValues = {
  ...garden,
  name: 'Palm House',
  roomCount: '1',
  placeType: 'HOUSE',
  bedrooms: [
    { beds: [{ type: 'QUEEN', count: 1 }], ownBathroom: true },
    {
      beds: [
        { type: 'BUNK', count: 1 },
        { type: 'SINGLE', count: 2 },
      ],
      ownBathroom: false,
    },
  ],
  bathrooms: '2',
  floorArea: '140',
  amenities: ['WIFI', 'POOL'],
  otherAmenities: 'Karaoke until 21:00, , Board games,Board games',
  smoking: 'NO',
  pets: 'ASK',
  quietHours: '22:00-07:00',
  otherRules: 'Please shower before using the pool.',
};

function issues(values: AccommodationFormValues): Record<string, string> {
  const result = accommodationFormSchema.safeParse(values);
  if (result.success) return {};
  return Object.fromEntries(result.error.issues.map((i) => [i.path.join('.'), i.message]));
}

describe('accommodationFormSchema', () => {
  it('turns a new room into the create request, in centavos and minutes', () => {
    const output = accommodationFormSchema.parse(garden);
    expect(output).toEqual({
      name: 'Garden room',
      description: '',
      roomCount: 2,
      guestsPerRoom: 3,
      adultsIncluded: 2,
      extraAdultFee: 50000,
      nightlyPrice: 300000,
      minNights: 1,
      checkInMinute: 840,
      checkOutMinute: 660,
      place: 'Corong-Corong, El Nido',
      depositPercent: 50,
      refundDays: 14,
      details: EMPTY_LISTING_DETAILS,
    });
    expect(createAccommodationRequestSchema.parse(output)).toEqual(output);
  });

  it('keeps the listing details, the free amenities one by one', () => {
    const { details } = accommodationFormSchema.parse(palmHouse);
    expect(details).toMatchObject({
      placeType: 'HOUSE',
      bathrooms: 2,
      floorArea: 140,
      otherAmenities: ['Karaoke until 21:00', 'Board games'],
      // Nobody picked the rule on parties: it is not said.
      houseRules: { smoking: 'NO', pets: 'ASK', parties: null, quietHours: '22:00-07:00' },
    });
  });

  it('asks for the refund days only with a deposit', () => {
    expect(issues({ ...garden, refundDays: '' })).toEqual({
      refundDays: 'Enter how many days before check-in.',
    });
    expect(
      accommodationFormSchema.parse({ ...garden, depositPercent: '', refundDays: '14' }),
    ).toMatchObject({ depositPercent: null, refundDays: null });
  });

  it('checks the rules across fields, on the field to change', () => {
    expect(issues({ ...garden, guestsPerRoom: '1' })).toEqual({
      guestsPerRoom: 'Use at least the adults included.',
    });
    expect(issues({ ...garden, checkOut: '15:00' })).toEqual({
      checkOut: 'Check out no later than check-in.',
    });
  });

  it('names each empty or wrong field', () => {
    expect(issues({ ...garden, name: '', place: ' ' })).toHaveProperty('name');
    expect(issues({ ...garden, place: ' ' })).toEqual({ place: 'Enter the address.' });
    expect(issues({ ...garden, nightlyPrice: '' })).toHaveProperty('nightlyPrice');
    expect(issues({ ...garden, minNights: '31' })).toEqual({
      minNights: 'Use at most 30 nights.',
    });
    expect(issues({ ...garden, otherAmenities: 'x'.repeat(61) })).toEqual({
      otherAmenities: 'Use at most 60 characters.',
    });
  });

  it('shows saved settings as they were typed', () => {
    const saved = accommodationFormSchema.parse(palmHouse);
    const { name, description, depositPercent, ...settings } = saved;
    const service = {
      kind: 'ACCOMMODATION',
      name,
      description,
      depositPercent,
      accommodation: { ...settings, seasons: [] },
    } as unknown as Service;
    const shown = accommodationToFormValues(service);
    expect(shown).toMatchObject({ checkIn: '14:00', nightlyPrice: '3000', parties: '' });
    expect(accommodationFormSchema.parse(shown)).toEqual(saved);
    expect(() => accommodationToFormValues({ ...service, kind: 'RENTAL' })).toThrow();
  });
});

describe('listingDetailsSchema', () => {
  it('refuses repeats, unknown words and an empty bedroom', () => {
    const ok = (change: object) =>
      listingDetailsSchema.safeParse({ ...EMPTY_LISTING_DETAILS, ...change }).success;
    expect(ok({})).toBe(true);
    expect(ok({ amenities: ['WIFI', 'WIFI'] })).toBe(false);
    expect(ok({ amenities: ['HELIPAD'] })).toBe(false);
    expect(ok({ bedrooms: [{ beds: [], ownBathroom: false }] })).toBe(false);
    const queen = { type: 'QUEEN', count: 1 };
    expect(ok({ bedrooms: [{ beds: [queen, queen], ownBathroom: false }] })).toBe(false);
  });
});

describe('seasonFormSchema', () => {
  const christmas: SeasonFormValues = {
    name: 'Christmas and New Year',
    firstNight: '2026-12-20',
    lastNight: '2027-01-03',
    nightlyPrice: '4,500',
  };
  const messages = (values: SeasonFormValues) =>
    seasonFormSchema.safeParse(values).error?.issues.map((i) => i.message) ?? [];

  it('gives the season request, and shows a saved one again', () => {
    const season = seasonFormSchema.parse(christmas);
    expect(season).toEqual({ ...christmas, nightlyPrice: 450000 });
    expect(seasonNights(season)).toBe(15);
    expect(seasonToFormValues({ ...season, id: 'x' })).toEqual({
      ...christmas,
      nightlyPrice: '4500',
    });
  });

  it('needs both nights, in order, and at most 366 of them', () => {
    expect(messages({ ...christmas, firstNight: '' })).toContain('Pick the first night.');
    expect(messages({ ...christmas, lastNight: '2026-12-19' })).toEqual([
      'The last night is on or after the first.',
    ]);
    expect(messages({ ...christmas, lastNight: '2027-12-20' })).toEqual([]);
    expect(messages({ ...christmas, lastNight: '2027-12-21' })).toEqual([
      'Use at most 366 nights.',
    ]);
  });
});
