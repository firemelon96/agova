import type { RentalOutage, RentalOutageClash } from '@agova/validation';
import { describe, expect, it } from 'vitest';
import {
  afterwardsLine,
  clashAdvice,
  clashBookingLine,
  clashHeadline,
  itemsOutNow,
  itemsOutOn,
  lastDayOutLabel,
  nowLabel,
  outagePeriodLabel,
} from '../src/lib/rental-outages';

const outage = (extra: Partial<RentalOutage>): RentalOutage => ({
  id: '7b0e8a53-6f0c-4b7f-9a59-0d3f6d1c2b11',
  serviceId: '7b0e8a53-6f0c-4b7f-9a59-0d3f6d1c2b12',
  count: 1,
  state: 'NOW',
  startsAt: '2026-12-15T02:00:00.000Z',
  endsAt: null,
  startDate: '2026-12-15',
  lastDate: null,
  note: '',
  ...extra,
});
const now = outage({ lastDate: '2026-12-18' });
const planned = outage({
  count: 2,
  state: 'PLANNED',
  startDate: '2027-01-04',
  lastDate: '2027-01-06',
});

describe('items out of use', () => {
  it('counts what is out now, and on a day', () => {
    expect(itemsOutNow([now, planned])).toBe(1);
    expect(itemsOutOn([now, planned], '2026-12-18')).toBe(1);
    expect(itemsOutOn([now, planned], '2026-12-19')).toBe(0);
    expect(itemsOutOn([outage({}), planned], '2027-01-04')).toBe(3);
  });

  it('says for how long', () => {
    expect(outagePeriodLabel(now)).toBe('Tue, 15 Dec until the end of Fri, 18 Dec 2026');
    expect(outagePeriodLabel(outage({}))).toBe('Since Tue, 15 Dec 2026, until further notice');
    expect(outagePeriodLabel(outage({ lastDate: '2026-12-15' }))).toBe(
      'Until the end of Tue, 15 Dec 2026',
    );
    expect(outagePeriodLabel(outage({ lastDate: '2027-01-02' }))).toBe(
      'Tue, 15 Dec 2026 until the end of Sat, 2 Jan 2027',
    );
    expect(outagePeriodLabel({ ...planned, lastDate: '2027-01-04' })).toBe(
      'All of Mon, 4 Jan 2027',
    );
    expect(outagePeriodLabel({ ...planned, lastDate: null })).toBe(
      'From Mon, 4 Jan 2027, until further notice',
    );
  });

  it('shows the time now where the business is', () => {
    expect(nowLabel(new Date('2026-12-16T06:10:00Z'), 'Asia/Manila')).toBe('Wed, 16 Dec, 14:10');
    expect(nowLabel(new Date('2026-12-16T16:10:00Z'), 'Asia/Manila')).toBe('Thu, 17 Dec, 00:10');
  });
});

describe('what taking some out does', () => {
  const line = (count: number, startDate: string | null, outages = [now, planned]) => {
    const l = afterwardsLine({ outages, itemCount: 6, count, startDate });
    return l && `${l.before}${l.total}${l.after}`;
  };

  it('adds to what is out now, or on the first day out', () => {
    expect(line(1, null)).toBe(
      '1 is already out of use. After this, 2 of 6 are out of use and 4 can be rented.',
    );
    expect(line(1, null, [])).toBe('After this, 1 of 6 is out of use and 5 can be rented.');
    expect(line(4, '2027-01-05')).toBe(
      '2 are already out of use then. From Tue, 5 Jan, 6 of 6 are out of use and none can be rented.',
    );
  });

  it('says nothing for a count that is not one, or more than are left', () => {
    expect(line(0, null)).toBeNull();
    expect(line(6, null)).toBeNull();
  });
});

describe('a refusal', () => {
  const booking = {
    id: '7b0e8a53-6f0c-4b7f-9a59-0d3f6d1c2b13',
    guestName: 'Ben Ocampo',
    status: 'CONFIRMED' as const,
    count: 3,
    localDate: '2026-12-17',
    localTime: '09:00',
    returnDate: '2026-12-19',
    returnTime: '09:00',
  };
  const clash: RentalOutageClash = {
    localDate: '2026-12-18',
    localTime: '10:00',
    free: 1,
    most: 1,
    lastDate: '2026-12-17',
    bookings: [booking],
    bookingCount: 1,
  };

  it('says when too few are free, and what is in the way', () => {
    expect(clashHeadline(clash)).toBe('Only 1 item is free from Fri, 18 Dec at 10:00.');
    expect(clashHeadline({ ...clash, free: 2 })).toBe(
      'Only 2 items are free from Fri, 18 Dec at 10:00.',
    );
    expect(clashHeadline({ ...clash, free: 0 })).toBe(
      'No items are free from Fri, 18 Dec at 10:00.',
    );
    expect(clashBookingLine(booking)).toBe('3 items · Thu, 17 Dec 09:00 → Sat, 19 Dec 09:00');
    expect(clashBookingLine({ ...booking, count: 1, status: 'PENDING' })).toBe(
      '1 item · Pending · Thu, 17 Dec 09:00 → Sat, 19 Dec 09:00',
    );
  });

  it('offers only what would work', () => {
    expect(clashAdvice(clash)).toBe(
      'Take out 1 instead, cancel a booking, or stop before they clash. Kumpas never cancels a booking for you.',
    );
    expect(clashAdvice({ ...clash, most: 0 })).toBe(
      'Cancel a booking or stop before they clash. Kumpas never cancels a booking for you.',
    );
    expect(clashAdvice({ ...clash, most: 0, lastDate: null })).toBe(
      'Cancel a booking. Kumpas never cancels a booking for you.',
    );
    expect(clashAdvice({ ...clash, bookings: [], bookingCount: 0, lastDate: null })).toBe(
      'Take out 1 instead or put some back in use.',
    );
    expect(lastDayOutLabel('2026-12-17')).toBe('Make Thu, 17 Dec the last day out');
  });
});
