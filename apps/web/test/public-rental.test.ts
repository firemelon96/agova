import { describe, expect, it, vi } from 'vitest';
import type { PublicRental } from '@agova/validation';
import { getPublicRentalAvailability } from '../src/lib/public';
import {
  fitPick,
  isComplete,
  onlineFreeLine,
  pickPrice,
  pickQuery,
  publicRentalLine,
  readPick,
  rentalPrices,
  shortestRentalLine,
} from '../src/lib/public-rental';

// Guests renting online (ADR-0021; boards RentalGuest and RentalBook).

const scooter: PublicRental = {
  id: '6f8a1f8e-5c0e-4d55-9d0c-0d6f1a3b2c4d',
  name: 'Scooter',
  description: '',
  guestsPerUnit: 2,
  hourlyPrice: 10000,
  dailyPrice: 50000,
  minHours: 3,
  minDays: 1,
  opensAtMinute: 7 * 60,
  closesAtMinute: 19 * 60,
  place: 'Our shop, Rizal Street',
  heldAtPickup: null,
  depositPercent: 30,
  bookableOnline: true,
  closedDates: ['2026-12-25'],
  photos: [],
};
const TODAY = '2026-12-16';
const LAST = '2028-12-15';
const read = (query: Record<string, string | string[]>, rental = scooter) =>
  readPick(query, rental, TODAY, LAST);

describe('readPick', () => {
  it('starts by the day at the shortest rental, with nothing picked', () => {
    const pick = read({});
    expect(pick).toEqual({
      date: null,
      startTime: null,
      unit: 'DAY',
      length: 1,
      guests: 1,
      count: 1,
    });
    expect(isComplete(pick)).toBe(false);
    expect(read({}, { ...scooter, dailyPrice: null, minDays: null })).toMatchObject({
      unit: 'HOUR',
      length: 3,
    });
  });

  it('reads back what pickQuery wrote', () => {
    const pick = fitPick(scooter, {
      date: '2026-12-17',
      startTime: '09:00',
      unit: 'DAY',
      length: 2,
      guests: 5,
      count: 3,
    });
    expect(read(Object.fromEntries(new URLSearchParams(pickQuery(pick))))).toEqual(pick);
    expect(isComplete(pick)).toBe(true);
  });

  it('drops dates and times nobody can book', () => {
    for (const date of ['2026-12-15', '2026-12-25', '2028-12-16', '2026-02-30', 'x']) {
      expect(read({ date }).date).toBeNull();
    }
    expect(read({ time: '05:00' }).startTime).toBeNull();
    expect(read({ time: '09:10' }).startTime).toBeNull();
    // By the hour, a pick-up leaves the shortest rental before closing.
    expect(read({ unit: 'HOUR', time: '18:00' }).startTime).toBeNull();
  });

  it('keeps numbers within what a booking takes', () => {
    expect(read({ length: '99' }).length).toBe(30);
    expect(read({ length: '-1', guests: '0', count: 'x' })).toMatchObject({
      length: 1,
      guests: 1,
      count: 1,
    });
    expect(read({ guests: '999999' }).guests).toBe(400);
    expect(read({ guests: ['2', '3'] }).guests).toBe(1);
  });
});

describe('fitPick', () => {
  it('raises the items to what the party needs', () => {
    expect(fitPick(scooter, { ...read({}), guests: 5 }).count).toBe(3);
    expect(fitPick(scooter, { ...read({}), guests: 2, count: 4 }).count).toBe(4);
  });

  it('shortens an hour rental to end by closing', () => {
    const pick = { ...read({ unit: 'HOUR' }), length: 8, startTime: '15:00' };
    expect(fitPick(scooter, pick).length).toBe(4);
  });
});

describe('the rental page’s lines', () => {
  it('prices the pick as the API does', () => {
    const quote = pickPrice(scooter, read({ length: '2', guests: '5' }));
    expect(quote.ok && quote.price.lines[0]?.label).toBe('3 items × 2 days');
    expect(quote.ok && quote.price.totalAmount).toBe(300000);
  });

  it('says what it is and its prices, by the day first', () => {
    expect(publicRentalLine(scooter)).toBe('Rental · by the hour or the day · each takes 2');
    expect(publicRentalLine({ ...scooter, hourlyPrice: null })).toContain('· by the day ·');
    expect(rentalPrices(scooter, 'PHP').map((p) => p.unit)).toEqual(['per day', 'per hour']);
    expect(shortestRentalLine(scooter)).toBe('Shortest rental: 3 hours, or 1 day.');
  });

  it('says what is free and whether the pick fits', () => {
    const line = (free: number, onlineFree: number, count: number) =>
      onlineFreeLine({ free, onlineFree }, count, 'El Nido Tours');
    expect(line(5, 3, 3)).toEqual({
      text: '5 free for your dates. Up to 3 can be booked online.',
      fits: true,
    });
    expect(line(4, 4, 1)).toEqual({ text: '4 free for your dates.', fits: true });
    expect(line(5, 3, 4)).toMatchObject({ fits: false });
    expect(line(5, 0, 1)).toMatchObject({ fits: false });
    expect(line(5, 0, 1).text).toContain('contact El Nido Tours');
    expect(line(0, 0, 1)).toMatchObject({ fits: false });
  });
});

describe('getPublicRentalAvailability', () => {
  const ask = (status: number, body: unknown) => {
    const fetchImpl = vi.fn<typeof fetch>(() => Promise.resolve(Response.json(body, { status })));
    const period = { date: '2026-12-17', startTime: '09:00', unit: 'DAY', length: 2 };
    return {
      fetchImpl,
      result: getPublicRentalAvailability(
        'http://api',
        '203.0.113.9',
        'el-nido',
        scooter.id,
        period,
        fetchImpl,
      ),
    };
  };

  it('asks for the period, passing the guest’s address on', async () => {
    const availability = {
      startsAt: '2026-12-17T01:00:00.000Z',
      endsAt: '2026-12-19T01:00:00.000Z',
      returnDate: '2026-12-19',
      returnTime: '09:00',
      free: 5,
      onlineFree: 3,
    };
    const { fetchImpl, result } = ask(200, { availability });
    expect(await result).toEqual({ state: 'ok', availability });
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe(
      `http://api/api/v1/public/organizations/el-nido/rentals/${scooter.id}/availability?date=2026-12-17&startTime=09%3A00&unit=DAY&length=2`,
    );
    expect(init?.headers).toEqual({ 'x-forwarded-for': '203.0.113.9' });
  });

  it('gives the reason of a refusal, and nothing of other failures', async () => {
    const error = { code: 'CONFLICT', message: 'Closed on this date.' };
    expect(await ask(409, { error }).result).toEqual({
      state: 'refused',
      message: 'Closed on this date.',
    });
    expect(await ask(404, { error }).result).toEqual({ state: 'not-found' });
    expect(await ask(500, { error }).result).toEqual({ state: 'unavailable' });
    expect(await ask(409, 'oops').result).toEqual({ state: 'unavailable' });
  });
});
