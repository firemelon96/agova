import type { BookingPriceLine, RentalOutage, StayAvailability } from '@agova/validation';
import { describe, expect, it } from 'vitest';
import {
  checkOutFor,
  groupedRows,
  nightRows,
  refundDueLine,
  refundTerms,
  ROOM_CLASH_WORDS,
  roomsLeftLine,
  roomsOutLabel,
  stayChoiceLine,
  stayFreeHeadline,
  stayPartyLabel,
  staySpan,
} from '../src/lib/stay-booking';

// The words of the StayNewBooking, StayNewBookingReview, StayBookingDetail and StayBlock boards.

const night = (date: string, unitAmount: number, season?: string): BookingPriceLine => ({
  kind: 'NIGHT',
  label: date,
  quantity: 1,
  unitAmount,
  amount: unitAmount,
  night: date,
  ...(season ? { season } : {}),
});
const lines: BookingPriceLine[] = [
  night('2026-12-18', 300000),
  night('2026-12-19', 300000),
  night('2026-12-20', 450000, 'Christmas and New Year'),
  {
    kind: 'EXTRA_ADULT',
    label: '1 extra adult × 3 nights',
    quantity: 3,
    unitAmount: 50000,
    amount: 150000,
  },
];

describe('the price of a stay', () => {
  it('is shown night by night, with the season for staff', () => {
    expect(nightRows(lines, 'PHP')).toEqual([
      { label: 'Fri 18 Dec', season: null, amount: 300000 },
      { label: 'Sat 19 Dec', season: null, amount: 300000 },
      { label: 'Sun 20 Dec', season: 'Christmas and New Year', amount: 450000 },
      { label: '1 extra adult × 3 nights × ₱500', season: null, amount: 150000 },
    ]);
  });

  it('is grouped by price in the review, and adds up to the same', () => {
    const rows = groupedRows(lines, 'PHP');
    expect(rows.map((r) => r.label)).toEqual([
      '2 nights × ₱3,000',
      '1 night × ₱4,500',
      '1 extra adult × 3 nights × ₱500',
    ]);
    const sum = (list: { amount: number }[]) => list.reduce((n, r) => n + r.amount, 0);
    expect(sum(rows)).toBe(sum(lines));
    const two = [{ ...night('2026-12-18', 300000), quantity: 2, amount: 600000 }];
    expect(groupedRows(two, 'PHP')[0]).toMatchObject({
      label: '2 rooms × 1 night × ₱3,000',
      amount: 600000,
    });
  });
});

describe('free rooms', () => {
  const free = (n: number[], closed = -1): StayAvailability => ({
    roomCount: 2,
    free: Math.min(...n),
    nights: n.map((f, i) => ({ night: `2026-12-${18 + i}`, free: f, closed: i === closed })),
  });
  it('says whether the rooms fit', () => {
    expect(stayFreeHeadline(free([1, 1, 2]), 1)).toEqual({
      text: '1 room is free for all 3 nights',
      fits: true,
    });
    expect(stayFreeHeadline(free([1, 2]), 2)).toEqual({
      text: 'Only 1 room is free for all 2 nights, fewer than the 2 asked for',
      fits: false,
    });
    expect(stayFreeHeadline(free([0]), 1).text).toBe('No room is free for this night');
    expect(stayFreeHeadline(free([2, 2], 1), 1)).toEqual({
      text: 'Closed on the night of Sat 19 Dec',
      fits: false,
    });
  });
});

describe('the stay in words', () => {
  it('names the choice, the party, the dates and the terms', () => {
    expect(
      stayChoiceLine({ nightlyPrice: 300000, adultsIncluded: 2, guestsPerRoom: 3 }, 'PHP'),
    ).toBe('₱3,000 a night · 2 adults included, 3 guests at most');
    expect(stayPartyLabel({ adults: 1, children: 2 })).toBe('1 adult, 2 children');
    expect(staySpan({ checkIn: '2026-12-18', checkOut: '2026-12-21' })).toBe('18 – 21 Dec 2026');
    expect(staySpan({ checkIn: '2026-12-30', checkOut: '2027-01-02' })).toBe(
      '30 Dec 2026 – 2 Jan 2027',
    );
    expect(refundTerms(14)).toContain('at least 14 days before check-in');
    expect(refundTerms(0)).toContain('by the check-in date');
    expect(refundTerms(null)).toBeNull();
  });

  it('keeps a check-out that still works', () => {
    expect(checkOutFor('2026-12-18', '', 2)).toBe('2026-12-20');
    expect(checkOutFor('2026-12-18', '2026-12-19', 2)).toBe('2026-12-20');
    expect(checkOutFor('2026-12-18', '2026-12-25', 2)).toBe('2026-12-25');
  });
});

describe('rooms out of use', () => {
  const out = (startDate: string, lastDate: string | null, count = 1): RentalOutage => ({
    id: '11111111-1111-4111-8111-111111111111',
    serviceId: '22222222-2222-4222-8222-222222222222',
    count,
    state: 'PLANNED',
    startsAt: `${startDate}T00:00:00.000Z`,
    endsAt: null,
    startDate,
    lastDate,
    note: '',
  });

  it('are named by their nights', () => {
    expect(roomsOutLabel(out('2026-12-21', '2026-12-22'))).toBe(
      '1 room · nights of 21 to 22 Dec 2026',
    );
    expect(roomsOutLabel(out('2026-12-21', '2026-12-21', 2))).toBe(
      '2 rooms · night of 21 Dec 2026',
    );
  });

  it('say what is left on the night with the most out', () => {
    const line = (rooms: number, outages: RentalOutage[]) =>
      roomsLeftLine({
        outages,
        roomCount: 3,
        rooms,
        firstNight: '2026-12-21',
        lastNight: '2026-12-24',
      });
    expect(line(1, [])).toEqual({
      out: '1 of 3 rooms is out of use on these nights.',
      left: '2 can still be booked here.',
    });
    expect(line(1, [out('2026-12-23', '2026-12-23')])?.left).toBe('1 can still be booked here.');
    expect(line(2, [out('2026-12-10', '2026-12-21')])?.left).toBe('None can be booked here.');
    expect(line(1, [out('2026-12-25', null)])?.left).toBe('2 can still be booked here.');
    expect(line(4, [])).toBeNull();
  });

  it('word a refusal in nights', () => {
    const clash = {
      localDate: '2026-12-18',
      localTime: '00:00',
      free: 1,
      most: 1,
      lastDate: '2026-12-17',
      bookings: [],
      bookingCount: 1,
    };
    expect(ROOM_CLASH_WORDS.headline(clash)).toBe(
      'Only 1 room is free on the night of Fri, 18 Dec.',
    );
    expect(ROOM_CLASH_WORDS.lastDate('2026-12-17')).toBe('Make Thu, 17 Dec the last night');
  });
});

describe('the deposit due back when a stay is cancelled', () => {
  const booking = (extra: object = {}) =>
    ({
      currency: 'PHP',
      depositAmount: 300000,
      payment: { paidAmount: 300000, refundedAmount: 0 },
      stay: { checkIn: '2026-12-18', refundDays: 14 },
      ...extra,
    }) as unknown as Parameters<typeof refundDueLine>[0];

  it('is all of it until the last day, and then depends on who cancels', () => {
    expect(refundDueLine(booking(), '2026-12-04', false)).toContain(
      '₱3,000.00 is due back in full',
    );
    expect(refundDueLine(booking(), '2026-12-05', false)).toContain(
      'If the guest cancels, you keep it.',
    );
    expect(refundDueLine(booking(), '2026-12-05', true)).toContain(
      'only if your business cancelled',
    );
  });

  it('is nothing when no deposit was paid, or it went back already', () => {
    const paid = (paidAmount: number, refundedAmount: number) =>
      booking({ payment: { paidAmount, refundedAmount } });
    expect(refundDueLine(paid(0, 0), '2026-12-04', false)).toBeNull();
    expect(refundDueLine(paid(300000, 300000), '2026-12-04', true)).toBeNull();
    expect(refundDueLine(paid(600000, 0), '2026-12-04', true)).toContain('₱3,000.00');
    expect(refundDueLine(booking({ depositAmount: null }), '2026-12-04', false)).toBeNull();
  });
});
