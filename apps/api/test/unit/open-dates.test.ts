import { describe, expect, it } from 'vitest';
import {
  dateOpen,
  mergeOpenStarts,
  openStarts,
  startKey,
  type OpenDatesService,
  type OpenStart,
} from '../../src/departures/open-dates';

// Friday 2026-12-11, 08:00 in Manila.
const now = new Date('2026-12-11T00:00:00Z');
const tz = 'Asia/Manila';

const tour: OpenDatesService = {
  id: 'tour-a',
  kind: 'TOUR',
  departurePeriods: [
    { name: 'Morning', startTime: '07:00' },
    { name: 'Afternoon', startTime: '13:00' },
  ],
  operatingWeekdays: [1, 2, 3, 4, 5, 6, 7],
  defaultCapacity: 12,
};

const label = (s: OpenStart) => `${s.startsAt.toISOString()} ${s.periodName}`;

describe('openStarts', () => {
  it('offers each period on each date, after now, with the default seats', () => {
    const starts = openStarts([tour], new Map(), {
      from: '2026-12-11',
      to: '2026-12-12',
      timezone: tz,
      now,
    });
    expect(starts.map(label)).toEqual([
      '2026-12-11T05:00:00.000Z Afternoon',
      '2026-12-11T23:00:00.000Z Morning',
      '2026-12-12T05:00:00.000Z Afternoon',
    ]);
    expect(starts.every((s) => s.capacity === 12 && s.serviceId === 'tour-a')).toBe(true);
  });

  it('skips weekdays the tour does not run and closed dates', () => {
    const weekends = { ...tour, operatingWeekdays: [6, 7] };
    const closed = new Map([['tour-a', new Set(['2026-12-13'])]]);
    const starts = openStarts([weekends], closed, {
      from: '2026-12-11',
      to: '2026-12-20',
      timezone: tz,
      now,
    });
    expect([...new Set(starts.map((s) => s.startsAt.toISOString().slice(0, 10)))]).toEqual([
      // Saturday 12th and the next weekend; Sunday 13th is closed. Morning starts are the day before in UTC.
      '2026-12-11',
      '2026-12-12',
      '2026-12-18',
      '2026-12-19',
      '2026-12-20',
    ]);
    expect(starts).toHaveLength(6);
  });

  it('offers nothing for a tour without departure periods', () => {
    const starts = openStarts([{ ...tour, departurePeriods: [] }], new Map(), {
      from: '2026-12-11',
      to: '2026-12-31',
      timezone: tz,
      now,
    });
    expect(starts).toEqual([]);
  });

  it('offers nothing before today or past the booking window', () => {
    expect(
      openStarts([tour], new Map(), { from: '2026-11-01', to: '2026-12-10', timezone: tz, now }),
    ).toEqual([]);
    // 730 days after 2026-12-11 is 2028-12-10.
    const edge = openStarts([tour], new Map(), {
      from: '2028-12-09',
      to: '2028-12-31',
      timezone: tz,
      now,
    });
    expect([...new Set(edge.map((s) => s.startsAt.toISOString().slice(0, 10)))].at(-1)).toBe(
      '2028-12-10',
    );
  });

  it('leaves out a time the clocks skip', () => {
    const night = { ...tour, departurePeriods: [{ name: 'Night', startTime: '02:30' }] };
    const starts = openStarts([night], new Map(), {
      from: '2027-03-13',
      to: '2027-03-15',
      timezone: 'America/New_York',
      now,
    });
    expect(starts.map((s) => s.startsAt.toISOString())).toEqual([
      '2027-03-13T07:30:00.000Z',
      '2027-03-15T06:30:00.000Z',
    ]);
  });
});

describe('dateOpen', () => {
  it('needs a running weekday and a date not closed', () => {
    const tour = (operatingWeekdays: number[]) => ({ kind: 'TOUR' as const, operatingWeekdays });
    expect(dateOpen(tour([5]), undefined, '2026-12-11')).toBe(true);
    expect(dateOpen(tour([6]), undefined, '2026-12-11')).toBe(false);
    expect(dateOpen(tour([5]), new Set(['2026-12-11']), '2026-12-11')).toBe(false);
  });

  it('is always open for a transfer: it runs on the trips staff schedule (ADR-0020)', () => {
    const transfer = { kind: 'TRANSFER' as const, operatingWeekdays: [6] };
    expect(dateOpen(transfer, new Set(['2026-12-11']), '2026-12-11')).toBe(true);
  });
});

describe('mergeOpenStarts', () => {
  const at = (h: number) => new Date(Date.UTC(2027, 0, 1, h));
  const start = (h: number): OpenStart => ({
    serviceId: 's',
    startsAt: at(h),
    periodName: 'P',
    capacity: 5,
  });
  const toOpen = (s: OpenStart) => ({ id: null, startsAt: s.startsAt });
  const row = (h: number) => ({ id: `d${h}`, startsAt: at(h) });

  it('merges by start and drops open starts a departure takes', () => {
    const taken = new Set([startKey('s', at(3))]);
    const { items, truncated } = mergeOpenStarts(
      [row(2), row(3)],
      [start(1), start(3), start(4)],
      taken,
      10,
      toOpen,
    );
    expect(items.map((i) => [i.id, i.startsAt.getUTCHours()])).toEqual([
      [null, 1],
      ['d2', 2],
      ['d3', 3],
      [null, 4],
    ]);
    expect(truncated).toBe(false);
  });

  it('cuts at the limit and drops open starts after a cut in the departures', () => {
    const rows = [row(1), row(2), row(5)];
    const { items, truncated } = mergeOpenStarts(rows, [start(3), start(6)], new Set(), 2, toOpen);
    expect(items.map((i) => i.id)).toEqual(['d1', 'd2']);
    expect(truncated).toBe(true);
    const fewRows = mergeOpenStarts([row(1)], [start(2), start(3)], new Set(), 2, toOpen);
    expect(fewRows.items.map((i) => i.startsAt.getUTCHours())).toEqual([1, 2]);
    expect(fewRows.truncated).toBe(true);
  });

  it('leaves out rows `keep` refuses', () => {
    const { items } = mergeOpenStarts(
      [row(1), row(2)],
      [],
      new Set(),
      10,
      toOpen,
      (r) => r.id !== 'd1',
    );
    expect(items.map((i) => i.id)).toEqual(['d2']);
  });
});
