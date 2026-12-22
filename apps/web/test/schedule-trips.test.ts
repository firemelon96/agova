import { describe, expect, it } from 'vitest';
import { scheduleCount, scheduleCountLabel } from '../src/lib/schedule-trips';

describe('scheduleCount (TransferSchedule board)', () => {
  it('counts the chosen weekdays in the range, times the distinct times', () => {
    // 1 to 31 January 2027: every day, two times.
    const all = scheduleCount({
      from: '2027-01-01',
      to: '2027-01-31',
      weekdays: [1, 2, 3, 4, 5, 6, 7],
      times: ['07:00', '13:00'],
    });
    expect(all).toEqual({ days: 31, perDay: 2, trips: 62 });
    expect(all && scheduleCountLabel(all)).toBe('This adds 62 trips: 31 days, 2 a day.');
    // Fridays only (1 Jan 2027 is a Friday): 1, 8, 15, 22, 29.
    expect(
      scheduleCount({ from: '2027-01-01', to: '2027-01-31', weekdays: [5], times: ['07:00'] }),
    ).toEqual({ days: 5, perDay: 1, trips: 5 });
  });

  it('takes one date when there is no end, and ignores repeated or unfinished times', () => {
    expect(
      scheduleCount({ from: '2027-01-01', to: '', weekdays: [5], times: ['07:00', '07:00', ''] }),
    ).toEqual({ days: 1, perDay: 1, trips: 1 });
    const one = { days: 1, perDay: 1, trips: 1 };
    expect(scheduleCountLabel(one)).toBe('This adds 1 trip: 1 day, 1 a day.');
  });

  it('has no count for dates that are not a range', () => {
    expect(
      scheduleCount({ from: '2027-01-02', to: '2027-01-01', weekdays: [5], times: [] }),
    ).toBeNull();
    expect(scheduleCount({ from: '', to: '', weekdays: [5], times: [] })).toBeNull();
  });
});
