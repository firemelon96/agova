import { BOOKING_AMOUNT_MAX_MINOR, bookingPriceSchema } from '@agova/validation';
import { describe, expect, it } from 'vitest';
import {
  checkRental,
  depositFor,
  heldWords,
  priceRental,
  rentalGuestLimit,
  rentalReturn,
  type RentalRequest,
  type RentalService,
} from '../src';

// The Kayak of the boards: 8 kayaks, 2 guests each, ₱200 an hour (2 h at least) or ₱900 a day,
// open 07:00 to 17:00.
const kayak: RentalService = {
  name: 'Kayak',
  itemCount: 8,
  guestsPerUnit: 2,
  hourlyPrice: 20000,
  dailyPrice: 90000,
  minHours: 2,
  minDays: 1,
  opensAtMinute: 7 * 60,
  closesAtMinute: 17 * 60,
};
// The Scooter: by the day only, ₱500.
const scooter: RentalService = {
  ...kayak,
  name: 'Scooter',
  itemCount: 6,
  hourlyPrice: null,
  minHours: null,
  dailyPrice: 50000,
  closesAtMinute: 19 * 60,
};

const fourHours: RentalRequest = {
  unit: 'HOUR',
  length: 4,
  count: 2,
  guests: 3,
  startMinute: 9 * 60,
};

function priced(result: ReturnType<typeof priceRental>) {
  if (!result.ok) throw new Error(result.message);
  return bookingPriceSchema.parse(result.price);
}

describe('priceRental', () => {
  it('prices items × hours × the hourly price (2 kayaks × 4 h × ₱200 = ₱1,600)', () => {
    const price = priced(priceRental(kayak, fourHours));
    expect(price.lines).toEqual([
      {
        kind: 'RENTAL',
        label: '2 items × 4 hours',
        quantity: 8,
        unitAmount: 20000,
        amount: 160000,
      },
    ]);
    expect(price).toMatchObject({
      serviceName: 'Kayak',
      listPriceAmount: 160000,
      priceAmount: 160000,
      includedFeesAmount: 0,
      payOnDayAmount: 0,
      totalAmount: 160000,
      overrideReason: null,
    });
  });

  it('prices items × days × the daily price (2 scooters × 1 day × ₱500 = ₱1,000)', () => {
    const price = priced(
      priceRental(scooter, { unit: 'DAY', length: 1, count: 2, guests: 3, startMinute: 8 * 60 }),
    );
    expect(price.lines[0]).toMatchObject({ label: '2 items × 1 day', quantity: 2, amount: 100000 });
    expect(price.totalAmount).toBe(100000);
    // The deposit works on the price as for tours: 30% of ₱1,000.
    expect(depositFor(price.priceAmount, 30)).toBe(30000);
  });

  it('takes an override with its reason, keeping the list price', () => {
    const price = priced(priceRental(kayak, fourHours, { amount: 150000, reason: 'Regular' }));
    expect(price).toMatchObject({
      listPriceAmount: 160000,
      priceAmount: 150000,
      totalAmount: 150000,
      overrideReason: 'Regular',
    });
  });

  it('refuses a total too large to keep', () => {
    const big = {
      ...kayak,
      dailyPrice: BOOKING_AMOUNT_MAX_MINOR,
      itemCount: 200,
      guestsPerUnit: 20,
    };
    const result = priceRental(big, {
      unit: 'DAY',
      length: 2,
      count: 1,
      guests: 1,
      startMinute: 480,
    });
    expect(result).toMatchObject({ ok: false, refusal: 'TOO_LARGE' });
  });

  it('refuses what checkRental refuses', () => {
    expect(priceRental(scooter, { ...fourHours, count: 1 })).toMatchObject({
      ok: false,
      refusal: 'NOT_BY_HOUR',
    });
  });
});

describe('checkRental', () => {
  const refusal = (service: RentalService, change: Partial<RentalRequest>) => {
    const result = checkRental(service, { ...fourHours, ...change });
    return result.ok ? null : result;
  };

  it('accepts a request within every limit', () => {
    expect(checkRental(kayak, fourHours)).toEqual({ ok: true });
  });

  it('refuses a way the rental is not rented', () => {
    expect(refusal(scooter, {})).toMatchObject({
      refusal: 'NOT_BY_HOUR',
      message: 'This rental is not rented by the hour.',
    });
    const hourOnly = { ...kayak, dailyPrice: null, minDays: null };
    expect(refusal(hourOnly, { unit: 'DAY', length: 1 })?.refusal).toBe('NOT_BY_DAY');
  });

  it('refuses a rental shorter than the shortest', () => {
    expect(refusal(kayak, { length: 1 })).toMatchObject({
      refusal: 'TOO_SHORT',
      message: 'The shortest rental is 2 hours.',
    });
    const twoDays = { ...scooter, minDays: 2 };
    expect(refusal(twoDays, { unit: 'DAY', length: 1 })?.message).toBe(
      'The shortest rental is 2 days.',
    );
  });

  it('takes pick-ups on the half hour while open, and the last one before closing', () => {
    expect(refusal(kayak, { startMinute: 9 * 60 + 15 })?.refusal).toBe('NOT_ON_HALF_HOUR');
    expect(refusal(kayak, { startMinute: 6 * 60 + 30 })).toMatchObject({
      refusal: 'CLOSED_AT_PICKUP',
      message: 'Pick-up is while the rental is open, 07:00 to 17:00.',
    });
    expect(refusal(kayak, { startMinute: 7 * 60 })).toBeNull();
    // A day rental can go out at 16:30 and comes back at 16:30; it can't at closing.
    expect(refusal(kayak, { unit: 'DAY', length: 1, startMinute: 16 * 60 + 30 })).toBeNull();
    expect(refusal(kayak, { unit: 'DAY', length: 1, startMinute: 17 * 60 })?.refusal).toBe(
      'CLOSED_AT_PICKUP',
    );
  });

  it('brings an hour rental back by closing, exactly at closing included', () => {
    expect(refusal(kayak, { startMinute: 13 * 60 })).toBeNull();
    expect(refusal(kayak, { startMinute: 13 * 60 + 30 })).toMatchObject({
      refusal: 'BACK_AFTER_CLOSING',
      message: 'An hour rental is back by closing, 17:00. For longer, rent it by the day.',
    });
  });

  it('refuses more items than the rental has', () => {
    expect(refusal(kayak, { count: 9, guests: 9 })).toMatchObject({
      refusal: 'TOO_MANY_ITEMS',
      message: 'This rental has 8 items.',
    });
    expect(refusal(kayak, { count: 8, guests: 8 })).toBeNull();
  });

  it('refuses more guests than the items take', () => {
    expect(rentalGuestLimit(kayak, 2)).toBe(4);
    expect(refusal(kayak, { guests: 4 })).toBeNull();
    expect(refusal(kayak, { guests: 5 })).toMatchObject({
      refusal: 'TOO_MANY_GUESTS',
      message: '2 items take at most 4 guests.',
    });
  });
});

describe('rentalReturn', () => {
  it('brings an hour rental back the same day', () => {
    expect(rentalReturn('2026-12-15', 9 * 60, 'HOUR', 4)).toEqual({
      date: '2026-12-15',
      minute: 13 * 60,
    });
  });

  it('brings a day rental back at its pick-up time on its last day, across months and years', () => {
    expect(rentalReturn('2026-12-15', 8 * 60, 'DAY', 1)).toEqual({
      date: '2026-12-16',
      minute: 8 * 60,
    });
    expect(rentalReturn('2026-12-30', 8 * 60, 'DAY', 3)).toEqual({
      date: '2027-01-02',
      minute: 8 * 60,
    });
    expect(rentalReturn('2028-02-28', 8 * 60, 'DAY', 1).date).toBe('2028-02-29');
  });
});

describe('heldWords', () => {
  it('says seats for a trip, and one item or several for a rental', () => {
    expect(heldWords(null)).toEqual({ name: 'seats', are: 'are', were: 'were', go: 'go' });
    expect(heldWords(null, { rooms: 1 }).name).toBe('room');
    expect(heldWords(null, { rooms: 2 })).toMatchObject({ name: 'rooms', are: 'are' });
    expect(heldWords({ count: 1 })).toEqual({ name: 'item', are: 'is', were: 'was', go: 'goes' });
    expect(heldWords({ count: 2 })).toMatchObject({ name: 'items', are: 'are' });
  });
});
