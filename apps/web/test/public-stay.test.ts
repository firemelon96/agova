import type { PublicStay, PublicStayNight } from '@agova/validation';
import { describe, expect, it } from 'vitest';
import {
  amenityGroups,
  dayLabel,
  guestHouseRules,
  isCompleteStay,
  otherStayLine,
  pickHint,
  pickStayDay,
  pickStayPrice,
  readStayPick,
  stayFacts,
  stayPickQuery,
  stayPriceNotes,
  tooManyGuests,
  type StayPick,
} from '../src/lib/public-stay';

// The Garden room of the StayWebsite board.
const garden: PublicStay = {
  id: '0b0b0b0b-0000-7000-8000-000000000001',
  name: 'Garden room',
  description: '',
  roomCount: 2,
  guestsPerRoom: 3,
  adultsIncluded: 2,
  extraAdultFee: 50000,
  nightlyPrice: 300000,
  seasons: [{ firstNight: '2026-12-20', lastNight: '2027-01-03', nightlyPrice: 450000 }],
  minNights: 1,
  checkInMinute: 840,
  checkOutMinute: 660,
  place: 'Corong-Corong, El Nido',
  depositPercent: 50,
  refundDays: 14,
  details: {
    placeType: 'ROOM',
    bedrooms: [],
    bathrooms: null,
    floorArea: null,
    amenities: [],
    otherAmenities: ['Kayak'],
    houseRules: { smoking: 'NO', pets: null, parties: 'ASK', quietHours: null, other: 'No shoes' },
  },
  house: null,
  rooms: [],
  bookableOnline: true,
  photos: [],
};
const none: StayPick = { checkIn: null, checkOut: null, adults: 2, children: 0 };
const [today, last] = ['2026-12-16', '2028-06-08'];
const read = (query: Record<string, string>, stay = garden) =>
  readStayPick(query, stay, today, last);
const nights = (states: Record<string, PublicStayNight['state']>) =>
  new Map(Object.entries(states));

describe('the choices in the address', () => {
  it('come back as they were kept', () => {
    const pick = { checkIn: '2026-12-18', checkOut: '2026-12-20', adults: 1, children: 2 };
    expect(read(Object.fromEntries(new URLSearchParams(stayPickQuery(pick))))).toEqual(pick);
    expect(read({})).toEqual(none);
  });

  it('drop nights nobody can book, and never break on nonsense', () => {
    expect(read({ checkIn: '2026-12-15', checkOut: '2026-12-18' })).toEqual(none);
    expect(read({ checkIn: '9999-12-31', checkOut: 'x' })).toEqual(none);
    const long = read({ checkIn: '2026-12-18', checkOut: '2027-02-01' });
    expect(long).toMatchObject({ checkIn: '2026-12-18', checkOut: null });
    const short = { checkIn: '2026-12-18', checkOut: '2026-12-19' };
    expect(read(short, { ...garden, minNights: 2 }).checkOut).toBeNull();
    expect(read({ adults: '99', children: '-1' })).toMatchObject({ adults: 3, children: 0 });
  });
});

describe('picking days', () => {
  const states = nights({
    '2026-12-18': 'FREE',
    '2026-12-19': 'LAST',
    '2026-12-20': 'TAKEN',
    '2026-12-21': 'FREE',
    '2026-12-22': 'HELD',
  });
  const from = (checkIn: string): StayPick => ({ ...none, checkIn });

  it('takes a check-in, then a check-out on the day a taken night starts', () => {
    const first = pickStayDay(none, '2026-12-18', states, garden);
    expect(first).toEqual({ pick: from('2026-12-18'), say: null });
    const second = pickStayDay(first.pick, '2026-12-20', states, garden);
    expect(second.say).toBeNull();
    expect(isCompleteStay(second.pick)).toBe(true);
    // Then a new day starts again.
    expect(pickStayDay(second.pick, '2026-12-21', states, garden).pick).toEqual(from('2026-12-21'));
  });

  it('refuses taken nights, saying which', () => {
    expect(pickStayDay(none, '2026-12-20', states, garden)).toEqual({
      pick: none,
      say: 'The night of Sun 20 Dec is taken. Choose another check-in.',
    });
    expect(pickStayDay(from('2026-12-18'), '2026-12-21', states, garden).say).toContain(
      'A night in between is taken.',
    );
    expect(pickStayDay(none, '2026-12-22', states, garden).say).toContain(
      'Try again in 15 minutes',
    );
  });

  it('keeps to the shortest and the longest stay', () => {
    const pick = from('2026-12-18');
    expect(pickStayDay(pick, '2026-12-19', states, { minNights: 2 }).say).toBe(
      'The shortest stay is 2 nights. Choose a later day to leave.',
    );
    expect(pickStayDay(pick, '2027-01-18', new Map(), garden).say).toContain('up to 30 nights');
    expect(pickStayDay(pick, '2027-01-17', new Map(), garden).say).toBeNull();
    expect(pickHint(pick, { minNights: 2 })).toBe(
      'Now choose the day you leave, 2 nights or more.',
    );
  });

  it('tells screen readers what each day is', () => {
    expect(dayLabel('2026-12-20', { state: 'TAKEN', pick: none, past: false })).toMatch(
      /20 December 2026, night taken, check-out only$/,
    );
    expect(
      dayLabel('2026-12-19', { state: 'LAST', pick: from('2026-12-19'), past: false }),
    ).toMatch(/1 left, check-in$/);
  });
});

describe('what the page says', () => {
  const pick = { checkIn: '2026-12-19', checkOut: '2026-12-21', adults: 3, children: 0 };

  it('prices each night in its season, with the extra adult', () => {
    const quote = pickStayPrice(garden, pick);
    // 3,000 + 4,500 + 2 × 500.
    expect(quote.ok && quote.price.totalAmount).toBe(850000);
    expect(stayPriceNotes(garden, 'PHP')).toEqual([
      'For 2 adults. One more adult is ₱500 a night. Children stay free.',
      'Nights of 20 Dec 2026 to 3 Jan 2027: ₱4,500 a night.',
    ]);
    expect(stayPriceNotes({ ...garden, extraAdultFee: 0, seasons: [] }, 'PHP')).toEqual([
      'For up to 3 guests. Children stay free.',
    ]);
  });

  it('counts children as guests, but only for the room', () => {
    expect(tooManyGuests(garden, { adults: 2, children: 1 })).toBeNull();
    expect(tooManyGuests(garden, { adults: 2, children: 2 })).toContain('sleeps up to 3');
  });

  it('gives the facts, and only the rules the business set', () => {
    expect(stayFacts(garden)).toEqual([
      'Sleeps up to 3',
      '2 rooms like this',
      'In from 14:00, out by 11:00',
    ]);
    expect(amenityGroups(garden.details)).toEqual([{ label: 'Also', items: ['Kayak'] }]);
    expect(guestHouseRules(garden.details.houseRules)).toEqual([
      'No smoking',
      'Parties and events: ask first',
      'No shoes',
    ]);
  });

  it('says whether the other place is free for the same nights', () => {
    const line = (p: StayPick, states: Record<string, PublicStayNight['state']> | null) =>
      otherStayLine(garden, p, states && nights(states), 'PHP');
    expect(line(none, null)).toBe('Choose your nights to see if it is free too.');
    expect(line(pick, { '2026-12-19': 'FREE' })).toBe(
      'Free on your nights. 2 nights come to ₱8,500.',
    );
    expect(line(pick, { '2026-12-20': 'TAKEN' })).toBe('Taken on one of your nights.');
    expect(line({ ...pick, children: 1 }, {})).toContain('too small for your group');
  });
});
