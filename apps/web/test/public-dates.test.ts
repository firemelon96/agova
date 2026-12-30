import type { PublicDeparture } from '@agova/validation';
import { describe, expect, it } from 'vitest';
import {
  DATE_CARDS,
  cardLabel,
  dateWindow,
  daySummaries,
  fromPickerDate,
  toPickerDate,
  tripDates,
  tripRangeModifiers,
  weekdayOf,
} from '../src/lib/public-dates';

const today = '2027-03-01';
const last = '2029-03-01';

describe('dateWindow', () => {
  it('starts the cards today, with no date chosen', () => {
    expect(dateWindow(today, last, {})).toEqual({ from: today, to: '2027-03-14', date: null });
    expect(DATE_CARDS).toBe(14);
  });

  it('keeps a chosen date inside the cards asked for, and moves the cards to one outside them', () => {
    expect(dateWindow(today, last, { from: '2027-03-08', date: '2027-03-10' })).toMatchObject({
      from: '2027-03-08',
      date: '2027-03-10',
    });
    expect(dateWindow(today, last, { from: '2027-03-08', date: '2027-05-20' })).toMatchObject({
      from: '2027-05-20',
      to: '2027-06-02',
      date: '2027-05-20',
    });
  });

  it('ignores dates before today or past the last date, and ends the cards at the last date', () => {
    expect(dateWindow(today, last, { from: '2027-02-01', date: '2027-02-27' })).toEqual({
      from: today,
      to: '2027-03-14',
      date: null,
    });
    expect(dateWindow(today, last, { date: '2029-03-02' }).date).toBeNull();
    expect(dateWindow(today, last, { from: '2029-02-25' })).toMatchObject({ to: last });
  });
});

describe('daySummaries', () => {
  const start = (localDate: string, over: Partial<PublicDeparture> = {}): PublicDeparture => ({
    id: null,
    serviceId: 's',
    startsAt: `${localDate}T00:00:00.000Z`,
    localDate,
    localTime: '08:00',
    periodName: 'Morning',
    seatsLeft: 10,
    capacity: null,
    onlineSeatsLeft: 10,
    privateAvailable: false,
    privateOnline: false,
    closed: false,
    ...over,
  });

  it('says open, full or closed for each date', () => {
    const days = daySummaries(
      '2027-03-01',
      '2027-03-03',
      [
        start('2027-03-01'),
        start('2027-03-01', { localTime: '13:00' }),
        start('2027-03-02', { seatsLeft: 0, onlineSeatsLeft: 0 }),
      ],
      { joinerEnabled: true },
    );
    expect(days).toEqual([
      { date: '2027-03-01', state: 'open', bookable: 2 },
      { date: '2027-03-02', state: 'full', bookable: 0 },
      { date: '2027-03-03', state: 'closed', bookable: 0 },
    ]);
  });

  it('says closed, not full, when a private package has every start of the date (ADR-0014)', () => {
    const shut = { seatsLeft: 0, onlineSeatsLeft: 0, closed: true };
    const days = daySummaries(
      '2027-03-01',
      '2027-03-02',
      [
        start('2027-03-01', shut),
        start('2027-03-01', { ...shut, localTime: '13:00' }),
        start('2027-03-02', shut),
        start('2027-03-02', { seatsLeft: 0, onlineSeatsLeft: 0, localTime: '13:00' }),
      ],
      { joinerEnabled: true },
    );
    expect(days.map((d) => d.state)).toEqual(['closed', 'full']);
  });

  it('counts a private trip guests can book online on a private-only tour', () => {
    const [day] = daySummaries(
      '2027-03-01',
      '2027-03-01',
      [start('2027-03-01', { privateAvailable: true, privateOnline: true })],
      { joinerEnabled: false },
    );
    expect(day?.state).toBe('open');
  });
});

describe('tripDates', () => {
  it('fills in the other days of a package from its start date', () => {
    expect(tripDates({ tourType: 'PACKAGE', durationDays: 3 }, '2027-02-27')).toEqual({
      start: '2027-02-27',
      end: '2027-03-01',
    });
    expect(tripDates({ tourType: 'DAY', durationDays: null }, today)).toEqual({
      start: today,
      end: today,
    });
  });
});

describe('dates', () => {
  it('turns calendar dates into picker dates and back', () => {
    expect(fromPickerDate(toPickerDate('2027-12-31'))).toBe('2027-12-31');
    expect(toPickerDate('2027-03-01').getDate()).toBe(1);
  });

  it('labels a date card and knows the weekday', () => {
    expect(cardLabel('2027-03-01')).toEqual({ weekday: 'Mon', day: '1', month: 'Mar' });
    expect(weekdayOf('2027-03-07')).toBe(7);
  });
});

describe('tripRangeModifiers', () => {
  it('marks nothing for a one-day trip or no date', () => {
    expect(tripRangeModifiers(null)).toEqual({ modifiers: {}, classNames: {} });
    expect(tripRangeModifiers({ start: '2027-03-05', end: '2027-03-05' }).modifiers).toEqual({});
  });

  it('marks a package as a range from its start to its end', () => {
    const { modifiers, classNames } = tripRangeModifiers({
      start: '2027-03-05',
      end: '2027-03-07',
    });
    expect(modifiers['range_start']).toEqual(toPickerDate('2027-03-05'));
    expect(modifiers['range_end']).toEqual(toPickerDate('2027-03-07'));
    expect(modifiers['range_middle']).toEqual({
      after: toPickerDate('2027-03-05'),
      before: toPickerDate('2027-03-07'),
    });
    expect(Object.keys(classNames).sort()).toEqual(['range_end', 'range_middle']);
  });
});
