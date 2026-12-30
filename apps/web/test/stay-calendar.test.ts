import type { Booking, StayNight, StayNights } from '@agova/validation';
import { describe, expect, it } from 'vitest';
import {
  barDetail,
  inSeason,
  monthNightLabel,
  packBars,
  pendingWord,
  roomRowLine,
  roomsOutBar,
  roomsTakenLine,
  stayBar,
  stayBookingsOf,
  stayDayRole,
  stayOn,
  type StayBooking,
} from '../src/lib/stay-calendar';

// Accommodation in Bookings Week, Month and the day sheet, on the boards' week of 13 December.
const WEEK = Array.from({ length: 7 }, (_, i) => `2026-12-${13 + i}`);

function stay(checkIn: string, checkOut: string, over: object = {}): StayBooking {
  const nights = Math.round((Date.parse(checkOut) - Date.parse(checkIn)) / 86_400_000);
  return {
    id: checkIn,
    status: 'CONFIRMED',
    request: null,
    adults: 2,
    children: 0,
    stay: { serviceId: 's1', serviceName: 'Garden room', checkIn, checkOut, nights, rooms: 1 },
    ...over,
  } as unknown as StayBooking;
}

describe('bars from midday to midday', () => {
  it('match the board: Ana from before, Joy within, Grace past the week', () => {
    expect(stayBar('2026-12-12', '2026-12-15', WEEK)).toEqual({
      start: 0,
      end: 5,
      fromBefore: true,
      goesOn: false,
    });
    expect(stayBar('2026-12-15', '2026-12-17', WEEK)).toMatchObject({ start: 5, end: 9 });
    expect(stayBar('2026-12-18', '2026-12-20', WEEK)).toEqual({
      start: 11,
      end: 14,
      fromBefore: false,
      goesOn: true,
    });
  });

  it('show a check-out on the first day and a check-in on the last, and nothing outside', () => {
    expect(stayBar('2026-12-10', '2026-12-13', WEEK)).toMatchObject({ start: 0, end: 1 });
    expect(stayBar('2026-12-19', '2026-12-21', WEEK)).toMatchObject({ start: 13, end: 14 });
    expect(stayBar('2026-12-10', '2026-12-12', WEEK)).toBeNull();
    expect(stayBar('2026-12-20', '2026-12-21', WEEK)).toBeNull();
  });

  it('give rooms out of use their last night, or no end', () => {
    expect(roomsOutBar({ startDate: '2026-12-15', lastDate: '2026-12-15' }, WEEK)).toMatchObject({
      start: 5,
      end: 7,
    });
    expect(roomsOutBar({ startDate: '2026-12-15', lastDate: null }, WEEK)).toMatchObject({
      end: 14,
      goesOn: true,
    });
  });

  it('share a row when one guest leaves the day another arrives', () => {
    const item = (id: string, from: string, to: string) => ({ id, bar: stayBar(from, to, WEEK)! });
    const rows = packBars([
      item('joy', '2026-12-15', '2026-12-17'),
      item('ana', '2026-12-12', '2026-12-15'),
      item('mia', '2026-12-14', '2026-12-16'),
    ]);
    expect(rows.map((r) => r.map((i) => i.id))).toEqual([['ana', 'joy'], ['mia']]);
  });
});

describe('what a stay says', () => {
  it('its guests, or when it ends after the week, and its rooms when several', () => {
    const grace = stay('2026-12-18', '2026-12-20');
    expect(barDetail(grace, stayBar('2026-12-18', '2026-12-20', WEEK)!)).toBe('to Sun 20');
    const two = stay('2026-12-15', '2026-12-17', { children: 1 });
    two.stay.rooms = 2;
    expect(barDetail(two, stayBar('2026-12-15', '2026-12-17', WEEK)!)).toBe('2 rooms · 3 guests');
  });

  it('whether it waits for an answer or a deposit', () => {
    const at = ['2026-12-15', '2026-12-17'] as const;
    expect(pendingWord(stay(...at))).toBeNull();
    expect(pendingWord(stay(...at, { status: 'PENDING' }))).toBe('pending');
    expect(pendingWord(stay(...at, { status: 'PENDING', request: { approvedAt: null } }))).toBe(
      'request',
    );
  });

  it('who arrives, stays and leaves on a day', () => {
    const { stay: s } = stay('2026-12-15', '2026-12-18');
    expect(stayDayRole(s, '2026-12-15')).toEqual({ role: 'Arrives', detail: '3 nights' });
    expect(stayDayRole(s, '2026-12-17')).toEqual({ role: 'Staying', detail: 'night 3 of 3' });
    expect(stayDayRole(s, '2026-12-18')).toEqual({ role: 'Leaves', detail: '3 nights' });
    expect(
      ['2026-12-14', '2026-12-15', '2026-12-18', '2026-12-19'].map((d) => stayOn(s, d)),
    ).toEqual([false, true, true, false]);
  });

  it('nothing once cancelled or expired', () => {
    const list = [
      stay('2026-12-18', '2026-12-20'),
      stay('2026-12-15', '2026-12-17'),
      stay('2026-12-14', '2026-12-15', { status: 'CANCELLED' }),
      stay('2026-12-14', '2026-12-15', { status: 'EXPIRED' }),
      { ...stay('2026-12-14', '2026-12-15'), stay: null },
    ] as unknown as Booking[];
    expect(stayBookingsOf(list).map((b) => b.id)).toEqual(['2026-12-15', '2026-12-18']);
  });
});

describe('nights', () => {
  const night = (over: Partial<StayNight> = {}): StayNight => ({
    night: '2026-12-18',
    free: 2,
    booked: 0,
    outOfUse: 0,
    closed: false,
    season: false,
    ...over,
  });
  const listing = (roomCount: number, over: Partial<StayNight> = {}): StayNights => ({
    serviceId: '0190a000-0000-7000-8000-000000000003',
    name: 'Garden room',
    roomCount,
    guestsPerRoom: 3,
    houseId: null,
    isHouse: false,
    nights: [night(over)],
    outages: [],
  });

  it('say how many are free, full or closed', () => {
    expect(monthNightLabel(night())).toBe('2 free');
    expect(monthNightLabel(night({ free: 0 }))).toBe('Full');
    expect(monthNightLabel(night({ closed: true }))).toBe('Closed');
    expect(roomRowLine(listing(2))).toBe('2 rooms · 3 guests at most');
  });

  it('count a house by its rooms, or as one when it is alone', () => {
    const house = { ...listing(1, { free: 0, booked: 1 }), isHouse: true };
    const rooms = [listing(1, { free: 0, booked: 1 }), listing(2, { free: 0, booked: 2 })];
    expect(roomsTakenLine([house, ...rooms], '2026-12-18')).toBe('3/3 rooms');
    expect(roomsTakenLine([house], '2026-12-18')).toBe('1/1 room');
    expect(roomRowLine(house)).toBe('Entire house · 3 guests at most');
  });

  it('add up the rooms booked or out of use on All, and mark a season', () => {
    const rooms = [listing(2, { free: 1, booked: 1 }), listing(1, { free: 1, season: true })];
    expect(roomsTakenLine(rooms, '2026-12-18')).toBe('1/3 rooms');
    expect(roomsTakenLine([], '2026-12-18')).toBeNull();
    expect(inSeason(rooms, '2026-12-18')).toBe(true);
    expect(inSeason(rooms, '2026-12-19')).toBe(false);
  });
});
