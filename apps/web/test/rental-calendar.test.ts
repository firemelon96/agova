import type { Booking, RentalDays } from '@agova/validation';
import { describe, expect, it } from 'vitest';
import { rowCells } from '../src/lib/booking-rows';
import {
  dayRole,
  firstName,
  freeLabel,
  lastDayOut,
  outageBar,
  outageOn,
  outageSpan,
  outageUntil,
  outOfUseLabel,
  outOfUseTotal,
  outOn,
  rentalBar,
  rentalBookingsOf,
  rentalRowLine,
  rentalsOutLine,
  type RentalBooking,
} from '../src/lib/rental-calendar';

// Rentals in Bookings Week, Month, the day sheet and the List (ADR-0021 task 8).

function rental(over: Partial<RentalBooking['rental']> = {}): RentalBooking['rental'] {
  return {
    serviceId: 's1',
    serviceName: 'Scooter',
    startsAt: '2026-12-13T00:00:00.000Z',
    endsAt: '2026-12-15T00:00:00.000Z',
    localDate: '2026-12-13',
    localTime: '08:00',
    returnDate: '2026-12-15',
    returnTime: '08:00',
    unit: 'DAY',
    length: 2,
    count: 1,
    place: 'Front desk',
    heldAtPickup: null,
    ...over,
  };
}
const WEEK = Array.from({ length: 7 }, (_, i) => `2026-12-${String(13 + i).padStart(2, '0')}`);

describe('days out', () => {
  it('ends a return at midnight on the day before', () => {
    expect(lastDayOut(rental())).toBe('2026-12-15');
    expect(lastDayOut(rental({ returnDate: '2026-12-15', returnTime: '00:00' }))).toBe(
      '2026-12-14',
    );
    // Within one day a midnight return cannot happen; the day stays.
    expect(lastDayOut(rental({ returnDate: '2026-12-13', returnTime: '12:00' }))).toBe(
      '2026-12-13',
    );
  });

  it('is out on the pick-up day, the days between and the return day', () => {
    expect(outOn(rental(), '2026-12-12')).toBe(false);
    expect(outOn(rental(), '2026-12-13')).toBe(true);
    expect(outOn(rental(), '2026-12-14')).toBe(true);
    expect(outOn(rental(), '2026-12-15')).toBe(true);
    expect(outOn(rental(), '2026-12-16')).toBe(false);
  });

  it('cuts a bar at the week’s edges', () => {
    expect(rentalBar(rental(), WEEK)).toEqual({
      start: 0,
      span: 3,
      fromBefore: false,
      goesOn: false,
    });
    expect(rentalBar(rental({ localDate: '2026-12-11', returnDate: '2026-12-21' }), WEEK)).toEqual({
      start: 0,
      span: 7,
      fromBefore: true,
      goesOn: true,
    });
    expect(rentalBar(rental({ localDate: '2026-12-01', returnDate: '2026-12-02' }), WEEK)).toBe(
      null,
    );
  });

  it('says what a booking does on a day', () => {
    expect(dayRole(rental(), '2026-12-13')).toBe('Pick-up');
    expect(dayRole(rental(), '2026-12-14')).toBe('Out all day');
    expect(dayRole(rental(), '2026-12-15')).toBe('Return');
    expect(dayRole(rental({ returnDate: '2026-12-13', returnTime: '13:00' }), '2026-12-13')).toBe(
      'Pick-up and return',
    );
    expect(dayRole(rental({ returnTime: '00:00' }), '2026-12-14')).toBe('Return');
  });
});

describe('free and out', () => {
  const scooters: RentalDays = {
    serviceId: 's1',
    name: 'Scooter',
    itemCount: 6,
    guestsPerUnit: 2,
    hourlyPrice: null,
    dailyPrice: 50000,
    outages: [],
    days: [
      { date: '2026-12-13', free: 5, out: 1, outOfUse: 0, closed: false },
      { date: '2026-12-14', free: 6, out: 0, outOfUse: 0, closed: false },
    ],
  };
  const kayaks: RentalDays = {
    ...scooters,
    serviceId: 's2',
    name: 'Kayak',
    itemCount: 8,
    hourlyPrice: 20000,
    days: [
      { date: '2026-12-13', free: 4, out: 4, outOfUse: 0, closed: false },
      { date: '2026-12-14', free: 8, out: 0, outOfUse: 0, closed: false },
    ],
  };

  it('words the free count by tone', () => {
    expect(freeLabel({ free: 0 }, 6)).toEqual({ text: '0 free', tone: 'none' });
    expect(freeLabel({ free: 6 }, 6)).toEqual({ text: 'All free', tone: 'all' });
    expect(freeLabel({ free: 5 }, 6)).toEqual({ text: '5 free', tone: 'some' });
  });

  it('describes a rental’s row', () => {
    expect(rentalRowLine(scooters)).toBe('6 · by the day · each takes 2');
    expect(rentalRowLine(kayaks)).toBe('8 · by the hour or day · each takes 2');
  });

  it('adds up what is out over every rental for the All month', () => {
    expect(rentalsOutLine([scooters, kayaks], '2026-12-13')).toBe('5 out');
    expect(rentalsOutLine([scooters, kayaks], '2026-12-14')).toBe('none out');
    expect(rentalsOutLine([], '2026-12-13')).toBeNull();
  });

  it('gives a bar the first name', () => {
    expect(firstName('  Ana  Reyes ')).toBe('Ana');
  });
});

describe('items out of use', () => {
  const tueToFri = { startDate: '2026-12-15', lastDate: '2026-12-18' };
  const noEnd = { startDate: '2026-12-10', lastDate: null };

  it('draws them on the days they are out, cut at the week’s edges', () => {
    const cut = { fromBefore: false, goesOn: false };
    expect(outageBar(tueToFri, WEEK)).toEqual({ start: 2, span: 4, ...cut });
    expect(outageBar(noEnd, WEEK)).toEqual({ start: 0, span: 7, fromBefore: true, goesOn: true });
    expect(outageBar({ startDate: '2026-12-20', lastDate: null }, WEEK)).toBeNull();
    expect(outageBar({ startDate: '2026-12-01', lastDate: '2026-12-12' }, WEEK)).toBeNull();
  });

  it('is out from its first day to the end of its last', () => {
    const on = (date: string) => outageOn(tueToFri, date);
    expect([on('2026-12-14'), on('2026-12-15'), on('2026-12-18'), on('2026-12-19')]).toEqual([
      false,
      true,
      true,
      false,
    ]);
    expect(outageOn(noEnd, '2027-12-10')).toBe(true);
  });

  it('says from when until when, with the date for a day outside the week', () => {
    expect(outageSpan(tueToFri, WEEK)).toBe('Tue → Fri');
    expect(outageSpan(noEnd, WEEK)).toBe('Thu, 10 Dec → further notice');
    expect(outageSpan({ ...tueToFri, lastDate: '2026-12-22' }, WEEK)).toBe('Tue → Tue, 22 Dec');
    expect(outageSpan({ ...tueToFri, lastDate: '2026-12-15' }, WEEK)).toBe('Tue');
    expect(outageUntil({ state: 'NOW', lastDate: '2026-12-18' })).toBe(
      'until the end of Fri, 18 Dec',
    );
    expect(outageUntil({ state: 'NOW', lastDate: null })).toBe('until further notice');
    // Put back early: not to the end of that day.
    expect(outageUntil({ state: 'PAST', lastDate: '2026-12-18' })).toBe('until Fri, 18 Dec');
  });

  it('counts them beside what is free', () => {
    const rentals = [1, 2].map((outOfUse) => ({
      days: [{ date: '2026-12-15', free: 3, out: 0, outOfUse, closed: false }],
    })) as unknown as RentalDays[];
    expect(outOfUseTotal(rentals, '2026-12-15')).toBe(3);
    expect(outOfUseTotal(rentals, '2026-12-16')).toBe(0);
    expect(outOfUseLabel({ outOfUse: 1 })).toBe('1 out of use');
    expect(outOfUseLabel({ outOfUse: 0 })).toBeNull();
    expect(outOfUseLabel(null)).toBeNull();
  });
});

describe('rental rows', () => {
  const base = {
    id: 'b1',
    adults: 3,
    children: 0,
    infants: 0,
    isPrivate: false,
    seatsHeld: 3,
    departure: null,
  };
  const later = { ...base, id: 'b2', rental: rental({ startsAt: '2026-12-14T00:00:00.000Z' }) };
  const sooner = { ...base, id: 'b3', rental: rental() };
  const tour = { ...base, id: 'b4', rental: null, departure: {} };

  it('keeps the rental bookings, by pick-up', () => {
    const list = [later, tour, sooner] as unknown as Booking[];
    expect(rentalBookingsOf(list).map((b) => b.id)).toEqual(['b3', 'b2']);
    const off = [
      { ...later, status: 'CANCELLED' },
      { ...sooner, status: 'EXPIRED' },
    ];
    expect(rentalBookingsOf(off as unknown as Booking[])).toEqual([]);
  });

  it('words a rental’s List row: item and count, its span, guests, and its own columns', () => {
    const b = { ...sooner, rental: rental({ count: 2 }) } as unknown as Booking;
    expect(rowCells(b, new Map())).toEqual({
      kind: 'RENTAL',
      what: 'Scooter × 2',
      route: null,
      when: 'Sun 13 Dec 08:00 → Tue 15 Dec 08:00',
      party: '3 guests',
      rental: { pickup: 'Sun 13 Dec · 08:00', returns: 'Tue 15 Dec · 08:00', length: '2 days' },
    });
    const hours = {
      ...sooner,
      rental: rental({ returnDate: '2026-12-13', returnTime: '12:00', unit: 'HOUR', length: 4 }),
    } as unknown as Booking;
    expect(rowCells(hours, new Map()).when).toBe('Sun 13 Dec · 08:00 – 12:00');
    expect(rowCells(hours, new Map()).rental?.length).toBe('4 hours');
  });
});
