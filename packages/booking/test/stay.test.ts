import { BOOKING_AMOUNT_MAX_MINOR, bookingPriceSchema } from '@agova/validation';
import { describe, expect, it } from 'vitest';
import {
  canCheckInOn,
  checkStay,
  clashingSeason,
  depositFor,
  nightCount,
  priceStay,
  refundTermsText,
  refundUntil,
  seasonOf,
  STAY_ONLINE_NIGHTS_MAX,
  stayNights,
  stayRefundDue,
  type StayRequest,
  type StayService,
} from '../src';

// The Garden room and Palm House of the boards, with their season prices.
const christmas = { name: 'Christmas and New Year', firstNight: '2026-12-20' };
const garden: StayService = {
  name: 'Garden room',
  roomCount: 2,
  guestsPerRoom: 3,
  adultsIncluded: 2,
  extraAdultFee: 50000,
  nightlyPrice: 300000,
  seasons: [
    {
      name: 'Peak season',
      firstNight: '2027-01-04',
      lastNight: '2027-05-31',
      nightlyPrice: 350000,
    },
    { ...christmas, lastNight: '2027-01-03', nightlyPrice: 450000 },
    { name: 'Holy Week', firstNight: '2027-03-21', lastNight: '2027-03-28', nightlyPrice: 400000 },
  ],
  minNights: 1,
};
const house: StayService = {
  name: 'Palm House',
  roomCount: 1,
  guestsPerRoom: 8,
  adultsIncluded: 6,
  extraAdultFee: 80000,
  nightlyPrice: 900000,
  seasons: [
    { ...christmas, lastNight: '2027-01-03', nightlyPrice: 1350000 },
    {
      name: 'Peak season',
      firstNight: '2027-01-04',
      lastNight: '2027-05-31',
      nightlyPrice: 1050000,
    },
  ],
  minNights: 2,
};

const stay = (checkIn: string, checkOut: string, more: Partial<StayRequest> = {}): StayRequest => ({
  checkIn,
  checkOut,
  rooms: 1,
  adults: 2,
  children: 0,
  ...more,
});

function priced(service: StayService, request: StayRequest) {
  const result = priceStay(service, request);
  if (!result.ok) throw new Error(result.message);
  return bookingPriceSchema.parse(result.price);
}
const total = (service: StayService, request: StayRequest) => priced(service, request).totalAmount;
const refusal = (result: ReturnType<typeof priceStay> | ReturnType<typeof checkStay>) =>
  result.ok ? null : result.refusal;

describe('nights', () => {
  it('are the dates from check-in up to, not including, check-out', () => {
    expect(stayNights('2026-12-30', '2027-01-02')).toEqual([
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
    ]);
    expect(nightCount('2028-02-28', '2028-03-01')).toBe(2);
    expect(stayNights('2026-12-18', '2026-12-18')).toEqual([]);
    expect(stayNights('2026-12-18', '2026-12-17')).toEqual([]);
  });
});

describe('seasonOf', () => {
  it('includes the first and last night', () => {
    const name = (night: string) => seasonOf(garden.seasons, night)?.name ?? null;
    expect(name('2026-12-19')).toBeNull();
    expect(name('2026-12-20')).toBe('Christmas and New Year');
    expect(name('2027-01-03')).toBe('Christmas and New Year');
    expect(name('2027-01-04')).toBe('Peak season');
    expect(name('2027-06-01')).toBeNull();
  });

  it('takes the shorter of two that overlap, in whatever order they come', () => {
    for (const seasons of [garden.seasons, [...garden.seasons].reverse()]) {
      expect(seasonOf(seasons, '2027-03-20')?.name).toBe('Peak season');
      expect(seasonOf(seasons, '2027-03-21')?.name).toBe('Holy Week');
      expect(seasonOf(seasons, '2027-03-28')?.name).toBe('Holy Week');
      expect(seasonOf(seasons, '2027-03-29')?.name).toBe('Peak season');
    }
  });
});

describe('priceStay', () => {
  it('charges each night at its own price, and extra adults (board: ₱12,000, ₱6,000 now)', () => {
    const price = priced(garden, stay('2026-12-18', '2026-12-21', { adults: 3 }));
    const night = { kind: 'NIGHT', quantity: 1 };
    expect(price.lines).toEqual([
      {
        ...night,
        label: 'Fri 18 Dec 2026',
        unitAmount: 300000,
        amount: 300000,
        night: '2026-12-18',
      },
      {
        ...night,
        label: 'Sat 19 Dec 2026',
        unitAmount: 300000,
        amount: 300000,
        night: '2026-12-19',
      },
      {
        ...night,
        label: 'Sun 20 Dec 2026',
        unitAmount: 450000,
        amount: 450000,
        night: '2026-12-20',
        season: 'Christmas and New Year',
      },
      {
        kind: 'EXTRA_ADULT',
        label: '1 extra adult × 3 nights',
        quantity: 3,
        unitAmount: 50000,
        amount: 150000,
      },
    ]);
    expect(price.totalAmount).toBe(1200000);
    expect(depositFor(price.priceAmount, 50)).toBe(600000);
  });

  it('never charges children (board: 2 adults and 1 child, 2 nights, ₱6,000)', () => {
    const price = priced(garden, stay('2026-12-15', '2026-12-17', { children: 1 }));
    expect(price.totalAmount).toBe(600000);
    expect(price.lines.every((l) => l.kind === 'NIGHT')).toBe(true);
  });

  it('crosses from one season into the next, and through a shorter one', () => {
    expect(total(garden, stay('2027-01-02', '2027-01-06'))).toBe(2 * 450000 + 2 * 350000);
    expect(total(garden, stay('2027-03-27', '2027-03-30'))).toBe(2 * 400000 + 350000);
  });

  it('counts the adults included across the rooms booked', () => {
    expect(total(garden, stay('2026-12-15', '2026-12-16', { rooms: 2, adults: 4 }))).toBe(600000);
    expect(total(garden, stay('2026-12-15', '2026-12-16', { rooms: 2, adults: 5 }))).toBe(650000);
  });

  it('prices an entire house', () => {
    expect(total(house, stay('2026-12-10', '2026-12-12', { adults: 7, children: 1 }))).toBe(
      2 * (900000 + 80000),
    );
    expect(total(house, stay('2027-01-02', '2027-01-05', { adults: 6 }))).toBe(
      2 * 1350000 + 1050000,
    );
  });

  it('charges the override in place of the price, and keeps the list price', () => {
    const result = priceStay(garden, stay('2026-12-15', '2026-12-17'), {
      override: { amount: 500000, reason: 'Returning guest' },
    });
    expect(result).toMatchObject({
      ok: true,
      price: {
        listPriceAmount: 600000,
        priceAmount: 500000,
        totalAmount: 500000,
        overrideReason: 'Returning guest',
      },
    });
  });

  it('has no line for a fee of nothing', () => {
    const free = { ...garden, extraAdultFee: 0 };
    expect(priced(free, stay('2026-12-15', '2026-12-16', { adults: 3 })).lines).toHaveLength(1);
  });

  it('refuses a total too large to keep', () => {
    const dear = { ...garden, nightlyPrice: BOOKING_AMOUNT_MAX_MINOR / 10 };
    expect(refusal(priceStay(dear, stay('2026-11-01', '2026-11-11')))).toBeNull();
    expect(refusal(priceStay(dear, stay('2026-11-01', '2026-11-12')))).toBe('TOO_LARGE');
  });
});

describe('checkStay', () => {
  it('refuses dates that are not a stay', () => {
    for (const [from, to] of [
      ['2026-12-18', '2026-12-18'],
      ['2026-12-18', '2026-12-17'],
      ['2026-02-30', '2026-03-05'],
      ['', '2026-12-18'],
    ] as const) {
      expect(refusal(checkStay(garden, stay(from, to)))).toBe('BAD_DATES');
    }
  });

  it('refuses a stay shorter than the shortest', () => {
    expect(checkStay(house, stay('2026-12-10', '2026-12-11'))).toEqual({
      ok: false,
      refusal: 'TOO_SHORT',
      message: 'The shortest stay is 2 nights.',
    });
  });

  it('takes 30 nights online and refuses 31, which staff may book', () => {
    const month = stay('2026-11-01', '2026-12-01');
    const longer = stay('2026-11-01', '2026-12-02');
    expect(checkStay(garden, month, STAY_ONLINE_NIGHTS_MAX)).toEqual({ ok: true, nights: 30 });
    expect(refusal(checkStay(garden, longer, STAY_ONLINE_NIGHTS_MAX))).toBe('TOO_LONG');
    expect(refusal(checkStay(garden, longer))).toBeNull();
    expect(refusal(checkStay(garden, stay('2026-01-01', '9999-01-01')))).toBe('TOO_LONG');
  });

  it('refuses more rooms than there are, or more guests than they take', () => {
    const one = (more: Partial<StayRequest>) =>
      refusal(checkStay(garden, stay('2026-12-15', '2026-12-16', more)));
    expect(one({ rooms: 3 })).toBe('TOO_MANY_ROOMS');
    // Children count toward the most guests though they pay nothing.
    expect(one({ children: 2 })).toBe('TOO_MANY_GUESTS');
    expect(one({ rooms: 2, adults: 4, children: 2 })).toBeNull();
  });
});

describe('clashingSeason', () => {
  const holyWeek = { name: 'Holy Week', firstNight: '2027-03-21', lastNight: '2027-03-28' };
  const peak = { name: 'Peak season', firstNight: '2027-01-04', lastNight: '2027-05-31' };
  it('finds a season of the same length sharing a night, never a longer or shorter one', () => {
    const at = (firstNight: string, lastNight: string) =>
      clashingSeason([peak, holyWeek], { firstNight, lastNight })?.name ?? null;
    expect(at('2027-03-28', '2027-04-04')).toBe('Holy Week');
    expect(at('2027-03-29', '2027-04-05')).toBeNull();
    expect(at('2027-03-22', '2027-03-28')).toBeNull();
  });
});

describe('canCheckInOn', () => {
  const at = (minute: number) => ({ date: '2026-12-18', minute });
  it('takes guests for tonight until the check-in time, and staff at any time', () => {
    expect(canCheckInOn('2026-12-18', at(14 * 60 - 1), 14 * 60, 'GUEST')).toBe(true);
    expect(canCheckInOn('2026-12-18', at(14 * 60), 14 * 60, 'GUEST')).toBe(false);
    expect(canCheckInOn('2026-12-18', at(23 * 60), 14 * 60, 'STAFF')).toBe(true);
  });

  it('takes any later date and no past one', () => {
    for (const by of ['STAFF', 'GUEST'] as const) {
      expect(canCheckInOn('2026-12-19', at(23 * 60), 14 * 60, by)).toBe(true);
      expect(canCheckInOn('2026-12-17', at(0), 14 * 60, by)).toBe(false);
    }
  });
});

describe('refunds', () => {
  const booked = { checkIn: '2027-01-10', refundDays: 14 };
  it('return the whole deposit up to 14 days before check-in, and nothing after', () => {
    expect(refundUntil(booked.checkIn, 14)).toBe('2026-12-27');
    expect(stayRefundDue(600000, booked, '2026-12-27', 'GUEST')).toBe(600000);
    expect(stayRefundDue(600000, booked, '2026-12-28', 'GUEST')).toBe(0);
  });

  it('say the last day to cancel, or that it has passed', () => {
    const until = 'Cancel by Sun 27 Dec 2026 to get the whole deposit back.';
    expect(refundTermsText('2027-01-10', 14)).toContain(until);
    expect(refundTermsText('2027-01-10', 14, '2026-12-27')).toContain(until);
    expect(refundTermsText('2027-01-10', 14, '2026-12-28')).toContain('is not returned if you');
    expect(refundTermsText('2027-01-10', 0, '2027-01-11')).toBe(
      'The deposit is not returned if you cancel.',
    );
  });

  it('return it all when the business cancels', () => {
    expect(stayRefundDue(600000, booked, '2027-01-10', 'BUSINESS')).toBe(600000);
  });
});
