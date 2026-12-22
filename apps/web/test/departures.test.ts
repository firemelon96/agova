import type { Departure } from '@agova/validation';
import { describe, expect, it } from 'vitest';
import {
  addDays,
  departureState,
  formatDateRange,
  formatLocalDate,
  getDepartures,
  groupByDate,
  isCreated,
  todayIn,
} from '../src/lib/departures';

const BASE = 'http://api.test';
const COOKIE = 'better-auth.session_token=abc.def';
const ORG_ID = '019a0000-0000-7000-8000-000000000001';
const SERVICE_ID = '019a0000-0000-7000-8000-000000000003';

function respondWith(expectedUrl: string, status: number, body: unknown): typeof fetch {
  return (input, init) => {
    expect(String(input as string)).toBe(expectedUrl);
    expect(new Headers(init?.headers).get('cookie')).toBe(COOKIE);
    return Promise.resolve(new Response(JSON.stringify(body), { status }));
  };
}

function departure(localDate: string, localTime: string): Departure {
  return {
    id: `019a0000-0000-7000-8000-${localDate.replaceAll('-', '')}${localTime.replace(':', '')}`,
    serviceId: SERVICE_ID,
    serviceName: 'Tour A',
    serviceKind: 'TOUR',
    startsAt: '2027-03-01T00:00:00.000Z',
    localDate,
    localTime,
    capacity: 20,
    seatsTaken: 0,
    seatsLeft: 20,
    isPrivate: false,
    periodName: null,
    closedByPackage: false,
    dateClosed: false,
    status: 'SCHEDULED',
  };
}

describe('getDepartures', () => {
  const url = `${BASE}/api/v1/organizations/${ORG_ID}/departures?from=2027-03-01&to=2027-03-14`;

  it('is signed-out without a cookie', async () => {
    const never: typeof fetch = () => Promise.reject(new Error('should not be called'));
    expect(await getDepartures(BASE, null, ORG_ID, { from: 'x', to: 'y' }, never)).toEqual({
      state: 'signed-out',
    });
  });

  it('returns departures and passes the service filter', async () => {
    const body = { departures: [departure('2027-03-01', '08:00')], truncated: false };
    expect(
      await getDepartures(
        BASE,
        COOKIE,
        ORG_ID,
        { from: '2027-03-01', to: '2027-03-14' },
        respondWith(url, 200, body),
      ),
    ).toEqual({ state: 'ok', ...body });
    expect(
      await getDepartures(
        BASE,
        COOKIE,
        ORG_ID,
        { from: '2027-03-01', to: '2027-03-14', serviceId: SERVICE_ID },
        respondWith(`${url}&serviceId=${SERVICE_ID}`, 200, { departures: [], truncated: false }),
      ),
    ).toEqual({ state: 'ok', departures: [], truncated: false });
  });

  it.each([
    [401, 'signed-out'],
    [404, 'not-found'],
    [400, 'unavailable'],
  ])('maps %d to %s', async (status, state) => {
    expect(
      await getDepartures(
        BASE,
        COOKIE,
        ORG_ID,
        { from: '2027-03-01', to: '2027-03-14' },
        respondWith(url, status, {}),
      ),
    ).toEqual({ state });
  });
});

describe('dates', () => {
  it('gives today in the organization timezone', () => {
    // 16:30 UTC on 6 December is 00:30 on 7 December in Manila.
    const instant = new Date('2026-12-06T16:30:00Z');
    expect(todayIn('Asia/Manila', instant)).toBe('2026-12-07');
    expect(todayIn('UTC', instant)).toBe('2026-12-06');
  });

  it('adds days across months and years', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28');
    expect(addDays('2027-03-01', 13)).toBe('2027-03-14');
  });

  it('formats a date for headings', () => {
    expect(formatLocalDate('2027-03-01')).toBe('Mon, 1 Mar 2027');
  });

  it('groups departures by date, keeping order', () => {
    const groups = groupByDate([
      departure('2027-03-01', '08:00'),
      departure('2027-03-01', '13:30'),
      departure('2027-03-02', '08:00'),
    ]);
    expect(groups.map((g) => [g.date, g.departures.length])).toEqual([
      ['2027-03-01', 2],
      ['2027-03-02', 1],
    ]);
  });
});

describe('isCreated', () => {
  it('tells departures from open dates without a departure (ADR-0015)', () => {
    const created = departure('2027-03-01', '08:00');
    const open = { ...created, id: null };
    expect([created, open].filter(isCreated)).toEqual([created]);
  });
});

describe('formatDateRange', () => {
  it('names the month and year once when they are shared', () => {
    expect(formatDateRange('2026-12-12', '2026-12-25')).toBe('12 – 25 Dec 2026');
    expect(formatDateRange('2026-11-28', '2026-12-04')).toBe('28 Nov – 4 Dec 2026');
    expect(formatDateRange('2026-12-28', '2027-01-03')).toBe('28 Dec 2026 – 3 Jan 2027');
    expect(formatDateRange('2026-12-12', '2026-12-12')).toBe('12 Dec 2026');
  });
});

describe('departureState', () => {
  const base = departure('2027-03-01', '08:00');

  it('names the most important state first', () => {
    expect(departureState({ ...base, seatsTaken: 4, seatsLeft: 16 })).toMatchObject({
      label: 'Booked',
      variant: 'success',
    });
    expect(departureState(base)).toMatchObject({ label: 'No bookings yet', variant: 'outline' });
    expect(departureState({ ...base, seatsLeft: 0 }).label).toBe('Full');
    expect(departureState({ ...base, id: null }).label).toBe('No bookings yet');
    expect(departureState({ ...base, dateClosed: true, seatsLeft: 0 }).label).toBe('Date closed');
    expect(departureState({ ...base, closedByPackage: true, dateClosed: true }).label).toBe(
      'Closed: private package',
    );
    expect(departureState({ ...base, isPrivate: true, closedByPackage: true }).label).toBe(
      'Private',
    );
    expect(departureState({ ...base, serviceKind: 'TRANSFER', isPrivate: true })).toMatchObject({
      label: 'Whole vehicle',
      title: 'Booked as the whole vehicle',
    });
    expect(departureState({ ...base, status: 'CANCELLED', isPrivate: true })).toMatchObject({
      label: 'Cancelled',
      variant: 'danger',
    });
  });
});
