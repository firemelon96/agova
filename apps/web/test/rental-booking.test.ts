import { describe, expect, it } from 'vitest';
import {
  dayCards,
  freeHeadline,
  itemsNeeded,
  lengthChoices,
  pickupTimes,
  rentalChoiceLine,
  rentalUnits,
  returnLine,
} from '../src/lib/rental-booking';

// The staff New booking for a rental (ADR-0021 task 7; board RentalNewBooking).
const scooter = {
  itemCount: 6,
  guestsPerUnit: 2,
  hourlyPrice: 20000,
  dailyPrice: 50000,
  minHours: 2,
  minDays: 1,
  opensAtMinute: 7 * 60,
  closesAtMinute: 19 * 60,
};

describe('rental booking choices', () => {
  it('offers hours and days as the rental is rented', () => {
    expect(rentalUnits(scooter)).toEqual(['HOUR', 'DAY']);
    expect(rentalUnits({ ...scooter, hourlyPrice: null })).toEqual(['DAY']);
  });

  it('gives pick-ups every 30 minutes while open, leaving the shortest hour rental', () => {
    const byDay = pickupTimes(scooter, 'DAY');
    expect(byDay[0]).toBe('07:00');
    expect(byDay.at(-1)).toBe('18:30');
    expect(pickupTimes(scooter, 'HOUR').at(-1)).toBe('17:00');
  });

  it('gives hours up to closing and days up to 30', () => {
    expect(lengthChoices(scooter, 'HOUR', '15:00')).toEqual([2, 3, 4]);
    const days = lengthChoices(scooter, 'DAY', '09:00');
    expect(days[0]).toBe(1);
    expect(days.at(-1)).toBe(30);
  });

  it('counts the items a party needs', () => {
    expect(itemsNeeded(5, 2)).toBe(3);
    expect(itemsNeeded(1, 2)).toBe(1);
  });

  it('says when the items are back', () => {
    expect(returnLine('2026-12-17', '09:00', 'DAY', 2)).toBe(
      'Back by Sat, 19 Dec 2026 at 09:00, the pick-up time on the last day.',
    );
    expect(returnLine('2026-12-17', '09:00', 'HOUR', 4)).toBe('Back by 13:00 the same day.');
    expect(returnLine('', '09:00', 'DAY', 2)).toBeNull();
  });

  it('words the rental card', () => {
    expect(rentalChoiceLine({ ...scooter, hourlyPrice: null }, 'PHP')).toBe(
      'By the day · ₱500.00 per day · each takes 2',
    );
  });

  it('says whether the items fit', () => {
    expect(freeHeadline(5, 3)).toEqual({ text: '5 free for the whole time, so 3 fit', fits: true });
    expect(freeHeadline(2, 3).fits).toBe(false);
    expect(freeHeadline(2, 3).text).toBe(
      'Only 2 free for the whole time, fewer than the 3 asked for',
    );
    expect(freeHeadline(0, 1).text).toBe('None free for the whole time');
  });

  it('labels each day of the period', () => {
    const cards = dayCards(
      {
        itemCount: 6,
        returnTime: '09:00',
        days: [
          { date: '2026-12-17', free: 6 },
          { date: '2026-12-18', free: 5 },
          { date: '2026-12-19', free: 5 },
        ],
      },
      '09:00',
    );
    expect(cards.map((c) => c.label)).toEqual(['Thu 17, from 09:00', 'Fri 18', 'Sat 19, to 09:00']);
    expect(cards[1]!.free).toBe('5 of 6 free');
    expect(
      dayCards(
        { itemCount: 6, returnTime: '13:00', days: [{ date: '2026-12-17', free: 4 }] },
        '09:00',
      )[0]!.label,
    ).toBe('Thu 17, 09:00 – 13:00');
  });
});
