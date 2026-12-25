import { describe, expect, it } from 'vitest';
import { createRentalOutageRequestSchema } from '../src/rental-outages';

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
