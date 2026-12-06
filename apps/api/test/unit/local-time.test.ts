import { describe, expect, it } from 'vitest';
import {
  datesBetween,
  fromLocal,
  LocalTimeError,
  startOfLocalDay,
  toLocal,
  weekdayOf,
} from '../../src/departures/local-time';

describe('fromLocal', () => {
  it('converts Manila wall-clock time to UTC (UTC+8, no DST)', () => {
    expect(fromLocal('2026-12-24', '08:00', 'Asia/Manila').toISOString()).toBe(
      '2026-12-24T00:00:00.000Z',
    );
    // Just after local midnight is the previous day in UTC.
    expect(fromLocal('2027-01-01', '00:30', 'Asia/Manila').toISOString()).toBe(
      '2026-12-31T16:30:00.000Z',
    );
  });

  it('handles UTC and zones west of it', () => {
    expect(fromLocal('2026-12-24', '08:00', 'UTC').toISOString()).toBe('2026-12-24T08:00:00.000Z');
    expect(fromLocal('2026-07-01', '09:15', 'America/New_York').toISOString()).toBe(
      '2026-07-01T13:15:00.000Z',
    );
    expect(fromLocal('2026-12-01', '09:15', 'America/New_York').toISOString()).toBe(
      '2026-12-01T14:15:00.000Z',
    );
  });

  it('refuses a time the clocks skip, and one they repeat', () => {
    // New York: 2026-03-08 02:00 jumps to 03:00; 2026-11-01 01:00–02:00 happens twice.
    expect(() => fromLocal('2026-03-08', '02:30', 'America/New_York')).toThrow(LocalTimeError);
    expect(() => fromLocal('2026-11-01', '01:30', 'America/New_York')).toThrow(/twice/);
    expect(fromLocal('2026-03-08', '03:30', 'America/New_York').toISOString()).toBe(
      '2026-03-08T07:30:00.000Z',
    );
  });

  it('round-trips with toLocal', () => {
    for (const tz of [
      'Asia/Manila',
      'UTC',
      'Europe/Berlin',
      'Australia/Adelaide',
      'Asia/Kathmandu',
    ]) {
      for (const [date, time] of [
        ['2026-12-06', '05:45'],
        ['2027-06-15', '23:59'],
        ['2028-02-29', '00:00'],
      ] as const) {
        const local = toLocal(fromLocal(date, time, tz), tz);
        expect([local.date, local.time]).toEqual([date, time]);
      }
    }
  });
});

describe('toLocal', () => {
  it('gives the local date, time and ISO weekday', () => {
    expect(toLocal(new Date('2026-12-06T16:30:00Z'), 'Asia/Manila')).toEqual({
      date: '2026-12-07',
      time: '00:30',
      weekday: 1,
    });
  });
});

describe('startOfLocalDay', () => {
  it('is local midnight on ordinary days', () => {
    expect(startOfLocalDay('2026-12-24', 'Asia/Manila').toISOString()).toBe(
      '2026-12-23T16:00:00.000Z',
    );
    expect(startOfLocalDay('2026-12-24', 'UTC').toISOString()).toBe('2026-12-24T00:00:00.000Z');
  });

  it('is the first midnight when midnight repeats, and 01:00 when it is skipped', () => {
    // Havana falls back from 01:00 to 00:00 on 1 November 2026 (UTC-4 to UTC-5)...
    expect(startOfLocalDay('2026-11-01', 'America/Havana').toISOString()).toBe(
      '2026-11-01T04:00:00.000Z',
    );
    // ...and springs forward from 00:00 to 01:00 on 14 March 2027.
    expect(startOfLocalDay('2027-03-14', 'America/Havana').toISOString()).toBe(
      '2027-03-14T05:00:00.000Z',
    );
  });
});

describe('calendar helpers', () => {
  it('lists dates inclusively, across months and leap days', () => {
    expect(datesBetween('2028-02-27', '2028-03-01')).toEqual([
      '2028-02-27',
      '2028-02-28',
      '2028-02-29',
      '2028-03-01',
    ]);
    expect(datesBetween('2026-12-06', '2026-12-06')).toEqual(['2026-12-06']);
    expect(datesBetween('2026-12-07', '2026-12-06')).toEqual([]);
  });

  it('gives ISO weekdays', () => {
    expect(weekdayOf('2026-12-06')).toBe(7);
    expect(weekdayOf('2026-12-07')).toBe(1);
  });
});
