import type { Booking, BookingStatus } from '@agova/validation';
import { describe, expect, it } from 'vitest';
import {
  addMonths,
  bookingsByDay,
  CALENDAR_DAYS,
  closedDayNotes,
  eventPeople,
  eventTone,
  formatMonth,
  formatWeek,
  holdsSeats,
  localNow,
  matchesStatus,
  monthGrid,
  monthOf,
  parseMonth,
  showsCancelled,
  statusFilterFrom,
  statusesOf,
  toCalendarEvents,
  tripEnd,
  weekStart,
} from '../src/lib/calendar';

describe('parseMonth', () => {
  it.each(['2026-12', '2027-01', '0001-01'])('accepts %j', (value) => {
    expect(parseMonth(value)).toBe(value);
  });
  it.each([undefined, '', '2026-13', '2026-00', '2026-1', '2026-12-01', '26-12', 'x'])(
    'refuses %j',
    (value) => {
      expect(parseMonth(value)).toBeNull();
    },
  );
});

describe('addMonths and monthOf', () => {
  it('crosses year boundaries both ways', () => {
    expect(addMonths('2026-12', 1)).toBe('2027-01');
    expect(addMonths('2027-01', -1)).toBe('2026-12');
    expect(addMonths('2026-05', 0)).toBe('2026-05');
    expect(addMonths('2026-05', -17)).toBe('2024-12');
    expect(addMonths('2026-05', 24)).toBe('2028-05');
  });
  it('gives the month of a date', () => {
    expect(monthOf('2026-12-07')).toBe('2026-12');
  });
  it('names the month', () => {
    expect(formatMonth('2026-12')).toBe('December 2026');
  });
});

describe('monthGrid', () => {
  it.each([
    // [month, first cell (a Sunday), weekday of the 1st]
    ['2026-11', '2026-11-01'], // the 1st is a Sunday: no days from the month before
    ['2026-12', '2026-11-29'], // the 1st is a Tuesday
    ['2027-05', '2027-04-25'], // the 1st is a Saturday: six days before
    ['2028-02', '2028-01-30'], // leap year
  ])('%s starts on %s and has six full weeks', (month, firstCell) => {
    const grid = monthGrid(month);
    expect(grid).toHaveLength(CALENDAR_DAYS);
    expect(grid[0]).toBe(firstCell);
    for (const date of grid.filter((_, i) => i % 7 === 0)) {
      expect(new Date(`${date}T00:00:00Z`).getUTCDay()).toBe(0);
    }
    expect(grid).toContain(`${month}-01`);
  });

  it('includes every day of the month, the 29th of a leap February included', () => {
    expect(monthGrid('2028-02')).toContain('2028-02-29');
    expect(monthGrid('2027-02')).not.toContain('2027-02-29');
    expect(monthGrid('2026-12').filter((d) => d.startsWith('2026-12'))).toHaveLength(31);
  });
});

function booking(
  id: string,
  localDate: string,
  localTime: string,
  status: BookingStatus = 'CONFIRMED',
): Booking {
  return {
    id,
    reference: id.toUpperCase(),
    status,
    holdExpiresAt: null,
    departure: {
      id: `dep-${localDate}-${localTime}`,
      serviceId: 'svc',
      serviceName: 'Tour A',
      startsAt: `${localDate}T00:00:00.000Z`,
      localDate,
      localTime,
      periodName: null,
      serviceKind: 'TOUR',
      routeFrom: null,
      routeTo: null,
    },
    adults: 2,
    children: 1,
    infants: 1,
    isPrivate: false,
    seatsHeld: 4,
    source: 'ONLINE',
    sourceNote: '',
    guest: { name: `Guest ${id}`, phone: '0917 000 0000', email: null },
    notes: '',
    pickupPlace: null,
    dropoffPlace: null,
    currency: 'PHP',
    price: {
      serviceName: 'Tour A',
      lines: [],
      listPriceAmount: 0,
      priceAmount: 0,
      includedFeesAmount: 0,
      payOnDayAmount: 0,
      totalAmount: 0,
      overrideReason: null,
    },
    depositAmount: null,
    payment: { amountDue: 0, paidAmount: 0, refundedAmount: 0, balanceAmount: 0, status: 'PAID' },
    request: null,
    createdAt: `2026-12-01T00:00:0${id.length}.000Z`,
    createdBy: null,
  };
}

describe('bookingsByDay', () => {
  const list = [
    booking('b', '2026-12-08', '13:00'),
    booking('a', '2026-12-08', '08:00'),
    booking('c', '2026-12-08', '08:00', 'CANCELLED'),
    booking('d', '2026-12-09', '08:00', 'EXPIRED'),
    booking('e', '2026-12-09', '09:00', 'NO_SHOW'),
  ];

  it('groups active bookings by local date in time order', () => {
    const days = bookingsByDay(list, 'active');
    expect(days.get('2026-12-08')?.map((b) => b.id)).toEqual(['a', 'b']);
    expect(days.has('2026-12-09')).toBe(false);
  });

  it('shows every status for all, and only that status for one', () => {
    expect(
      bookingsByDay(list, 'NO_SHOW')
        .get('2026-12-09')
        ?.map((b) => b.id),
    ).toEqual(['e']);
    expect(
      bookingsByDay(list, 'CANCELLED')
        .get('2026-12-08')
        ?.map((b) => b.id),
    ).toEqual(['c']);
    const days = bookingsByDay(list, 'all');
    expect(days.get('2026-12-08')?.map((b) => b.id)).toEqual(['a', 'c', 'b']);
    expect(days.get('2026-12-09')?.map((b) => b.id)).toEqual(['d', 'e']);
  });

  it('leaves out days with nothing to show', () => {
    expect(bookingsByDay([booking('x', '2026-12-10', '08:00', 'CANCELLED')], 'active').size).toBe(
      0,
    );
  });
});

describe('event helpers', () => {
  it.each([
    ['CONFIRMED', 'confirmed', true],
    ['PENDING', 'pending', true],
    ['COMPLETED', 'done', true],
    ['NO_SHOW', 'done', true],
    ['CANCELLED', 'cancelled', false],
    ['EXPIRED', 'cancelled', false],
  ] as const)('%s is %s', (status, tone, holds) => {
    expect(eventTone(status)).toBe(tone);
    expect(holdsSeats(status)).toBe(holds);
  });

  it('counts everyone aboard', () => {
    expect(eventPeople({ adults: 2, children: 1, infants: 1 })).toBe(4);
  });
});

describe('week helpers', () => {
  it('starts weeks on the Sunday on or before the date', () => {
    expect(weekStart('2026-12-09')).toBe('2026-12-06');
    expect(weekStart('2026-12-06')).toBe('2026-12-06');
    expect(weekStart('2027-01-02')).toBe('2026-12-27');
  });

  it('names the week, across months and years', () => {
    expect(formatWeek('2026-12-06')).toBe('6 – 12 Dec 2026');
    expect(formatWeek('2026-11-29')).toBe('29 Nov – 5 Dec 2026');
    expect(formatWeek('2026-12-27')).toBe('27 Dec 2026 – 2 Jan 2027');
  });
});

describe('localNow', () => {
  it("gives the organization's wall-clock time without an offset", () => {
    const instant = new Date('2026-12-09T17:30:05Z');
    expect(localNow('Asia/Manila', instant)).toBe('2026-12-10T01:30:05');
    expect(localNow('UTC', instant)).toBe('2026-12-09T17:30:05');
    expect(localNow('America/Los_Angeles', instant)).toBe('2026-12-09T09:30:05');
  });
});

describe('toCalendarEvents', () => {
  const list = [
    booking('b', '2026-12-08', '13:00'),
    booking('a', '2026-12-08', '08:00'),
    booking('c', '2026-12-08', '07:00', 'CANCELLED'),
    { ...booking('s', '2026-12-09', '06:30'), source: 'WALK_IN' as const },
  ];

  it("places staff and online bookings at the departure's local date and time", () => {
    // The UTC instant is ignored on purpose: FullCalendar runs in UTC mode on local times.
    const one = (id: string) => ({ bookingId: id, days: 1 });
    expect(toCalendarEvents(list, 'active')).toEqual([
      { id: 'a', title: 'Guest a', start: '2026-12-08T08:00:00', extendedProps: one('a') },
      { id: 'b', title: 'Guest b', start: '2026-12-08T13:00:00', extendedProps: one('b') },
      { id: 's', title: 'Guest s', start: '2026-12-09T06:30:00', extendedProps: one('s') },
    ]);
  });

  it('includes cancelled and expired ones only when the filter asks', () => {
    expect(toCalendarEvents(list, 'all').map((e) => e.id)).toEqual(['c', 'a', 'b', 's']);
  });
});

describe('package days', () => {
  const pkg = (status?: BookingStatus) => ({
    ...booking('p', '2026-12-30', '07:30', status),
    departure: { ...booking('p', '2026-12-30', '07:30').departure, serviceId: 'svc-pkg' },
  });

  it('shows a package booking as one bar from its first to its last day', () => {
    // FullCalendar's end is exclusive: a 3-day trip from 30 Dec ends before 2 Jan.
    expect(toCalendarEvents([pkg()], 'active', { 'svc-pkg': 3 })).toEqual([
      {
        id: 'p',
        title: 'Guest p',
        start: '2026-12-30',
        end: '2027-01-02',
        allDay: true,
        extendedProps: { bookingId: 'p', days: 3 },
      },
    ]);
  });

  it('follows the status filter', () => {
    expect(toCalendarEvents([pkg('CANCELLED')], 'active', { 'svc-pkg': 3 })).toEqual([]);
    expect(toCalendarEvents([pkg('CANCELLED')], 'all', { 'svc-pkg': 3 })).toHaveLength(1);
  });

  it('gives the last day of a trip', () => {
    expect(tripEnd('2026-12-30', 3)).toBe('2027-01-01');
    expect(tripEnd('2026-12-30', 1)).toBe('2026-12-30');
  });
});

describe('closedDayNotes', () => {
  const services = [
    { serviceName: 'Tour B', closedDates: [{ date: '2026-12-15', note: 'Typhoon' }] },
    {
      serviceName: 'Tour A',
      closedDates: [
        { date: '2026-12-15', note: 'Typhoon' },
        { date: '2026-12-25', note: '' },
      ],
    },
  ];

  it('names the closed tours on the day when all services show, without shading it', () => {
    const notes = closedDayNotes(services, false);
    expect(notes.get('2026-12-15')).toEqual({ text: 'Tour A, Tour B', shaded: false });
    expect(notes.get('2026-12-25')).toEqual({ text: 'Tour A', shaded: false });
    expect(notes.has('2026-12-16')).toBe(false);
  });

  it('shades the day and gives the note when one service shows', () => {
    const notes = closedDayNotes([services[1]!], true);
    expect(notes.get('2026-12-15')).toEqual({ text: 'Typhoon', shaded: true });
    expect(notes.get('2026-12-25')).toEqual({ text: '', shaded: true });
  });
});

describe('status filter', () => {
  it('reads the address, keeping the older ?cancelled=1 as every status', () => {
    expect(statusFilterFrom(undefined, undefined)).toBe('active');
    expect(statusFilterFrom('all', undefined)).toBe('all');
    expect(statusFilterFrom('PENDING', undefined)).toBe('PENDING');
    expect(statusFilterFrom('NO_SHOW', '1')).toBe('NO_SHOW');
    expect(statusFilterFrom(undefined, '1')).toBe('all');
    expect(statusFilterFrom('pending', undefined)).toBe('active');
    expect(statusFilterFrom('anything', '0')).toBe('active');
  });

  it('names the statuses to ask the API for', () => {
    expect(statusesOf('active')).toEqual(['PENDING', 'CONFIRMED']);
    expect(statusesOf('all')).toBeUndefined();
    expect(statusesOf('NO_SHOW')).toEqual(['NO_SHOW']);
  });

  it.each([
    ['active', ['PENDING', 'CONFIRMED']],
    ['all', ['PENDING', 'CONFIRMED', 'COMPLETED', 'NO_SHOW', 'CANCELLED', 'EXPIRED']],
    ['COMPLETED', ['COMPLETED']],
  ] as const)('%s lets through %j', (filter, passing) => {
    const all = ['PENDING', 'CONFIRMED', 'COMPLETED', 'NO_SHOW', 'CANCELLED', 'EXPIRED'] as const;
    expect(all.filter((s) => matchesStatus(s, filter))).toEqual(passing);
  });

  it('knows when cancelled and expired can show, for the legend', () => {
    expect(showsCancelled('active')).toBe(false);
    expect(showsCancelled('CONFIRMED')).toBe(false);
    expect(showsCancelled('all')).toBe(true);
    expect(showsCancelled('EXPIRED')).toBe(true);
  });
});
