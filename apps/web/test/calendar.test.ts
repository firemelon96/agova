import { describe, expect, it } from 'vitest';
import {
  addMonths,
  CALENDAR_DAYS,
  eventTone,
  formatMonth,
  formatWeek,
  holdsSeats,
  localNow,
  monthGrid,
  monthOf,
  parseMonth,
  statusFilterFrom,
  statusesOf,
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

describe('tripEnd', () => {
  it('gives the last day of a trip', () => {
    expect(tripEnd('2026-12-30', 3)).toBe('2027-01-01');
    expect(tripEnd('2026-12-30', 1)).toBe('2026-12-30');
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
});
