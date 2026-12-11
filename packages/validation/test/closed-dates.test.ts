import { describe, expect, it } from 'vitest';
import { closeDateRequestSchema, listClosedDatesQuerySchema } from '../src/closed-dates';
import { createServiceRequestSchema, operatingWeekdaysSchema } from '../src/services';

describe('operatingWeekdaysSchema', () => {
  it('sorts and removes repeated days', () => {
    expect(operatingWeekdaysSchema.parse([7, 1, 6, 1])).toEqual([1, 6, 7]);
  });

  it.each([[[]], [[0]], [[8]], [[1.5]]])('refuses %j', (days) => {
    expect(operatingWeekdaysSchema.safeParse(days).success).toBe(false);
  });

  it('asks for at least one day', () => {
    const result = operatingWeekdaysSchema.safeParse([]);
    expect(result.error?.issues[0]?.message).toBe('Pick at least one day the tour runs.');
  });

  it('runs a new tour every day unless told otherwise', () => {
    const created = createServiceRequestSchema.parse({
      name: 'Tour A',
      durationMinutes: 480,
      defaultCapacity: 10,
      adultPrice: 150000,
      departurePeriods: [{ name: 'Morning', startTime: '08:00' }],
    });
    expect(created.operatingWeekdays).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });
});

describe('closeDateRequestSchema', () => {
  it('trims the note and defaults it to empty', () => {
    expect(closeDateRequestSchema.parse({})).toEqual({ note: '' });
    expect(closeDateRequestSchema.parse({ note: '  Typhoon ' })).toEqual({ note: 'Typhoon' });
  });

  it.each([['a'.repeat(201)], ['Line\nbreak']])('refuses the note %j', (note) => {
    expect(closeDateRequestSchema.safeParse({ note }).success).toBe(false);
  });
});

describe('listClosedDatesQuerySchema', () => {
  it('takes a year', () => {
    expect(
      listClosedDatesQuerySchema.safeParse({ from: '2027-01-01', to: '2027-12-31' }).success,
    ).toBe(true);
  });

  it.each([
    [{ from: '2027-01-02', to: '2027-01-01' }, 'End on or after the start date.'],
    [{ from: '2027-01-01', to: '2028-01-02' }, 'Use at most 366 days.'],
    [{ from: '2027-02-30', to: '2027-03-01' }, 'This date does not exist.'],
  ])('refuses %j', (query, message) => {
    const result = listClosedDatesQuerySchema.safeParse(query);
    expect(result.error?.issues[0]?.message).toBe(message);
  });
});
