import { describe, expect, it } from 'vitest';
import { createRentalOutageRequestSchema, rentalOutageFormSchema } from '../src/rental-outages';

const base = {
  idempotencyKey: '7b0e8a53-6f0c-4b7f-9a59-0d3f6d1c2b11',
  count: 1,
  startDate: null,
  lastDate: null,
};
const ok = (extra: object) =>
  createRentalOutageRequestSchema.safeParse({ ...base, ...extra }).success;

describe('taking rental items out of use', () => {
  it('takes now or a day, and a last day or until further notice', () => {
    expect(createRentalOutageRequestSchema.parse(base)).toMatchObject({ note: '' });
    expect(ok({ startDate: '2027-01-04', lastDate: '2027-01-04' })).toBe(true);
    expect(ok({ lastDate: '2027-01-06', note: '  Flat tyre ' })).toBe(true);
  });

  it('refuses a bad count, dates the wrong way round, and a long or two-line note', () => {
    expect(ok({ count: 0 })).toBe(false);
    expect(ok({ count: 1.5 })).toBe(false);
    expect(ok({ count: 201 })).toBe(false);
    expect(ok({ startDate: '2027-01-05', lastDate: '2027-01-04' })).toBe(false);
    expect(ok({ note: 'x'.repeat(201) })).toBe(false);
    expect(ok({ note: 'two\nlines' })).toBe(false);
    expect(ok({ startDate: undefined })).toBe(false);
  });
});

describe('the "Take out of use" form', () => {
  const values = {
    count: '2',
    from: 'NOW',
    startDate: '',
    until: 'NOTICE',
    lastDate: '',
    note: ' Flat tyre ',
  };
  const parse = (extra: object) => rentalOutageFormSchema(6).safeParse({ ...values, ...extra });
  const issues = (extra: object) =>
    parse(extra).error?.issues.map((i) => [i.path.join('.'), i.message]) ?? [];

  it('sends null for now and for further notice, whatever days were picked before', () => {
    expect(parse({ startDate: '2027-01-04', lastDate: '2027-01-06' }).data).toEqual({
      count: 2,
      startDate: null,
      lastDate: null,
      note: 'Flat tyre',
    });
    expect(
      parse({ from: 'DAY', startDate: '2027-01-04', until: 'DAY', lastDate: '2027-01-04' }).data,
    ).toMatchObject({ startDate: '2027-01-04', lastDate: '2027-01-04' });
  });

  it('asks for the days chosen, in order, and for no more items than there are', () => {
    expect(issues({ from: 'DAY', until: 'DAY' })).toEqual([
      ['startDate', 'Pick a day.'],
      ['lastDate', 'Pick a day.'],
    ]);
    expect(
      issues({ from: 'DAY', startDate: '2027-01-05', until: 'DAY', lastDate: '2027-01-04' }),
    ).toEqual([['lastDate', 'End on or after the first day out.']]);
    expect(issues({ count: '7' })).toEqual([['count', 'You have 6.']]);
    expect(issues({ count: '0' })).toEqual([['count', 'Take out at least 1.']]);
    expect(issues({ count: '1.5' })).toEqual([['count', 'Enter a whole number.']]);
  });
});
