import { describe, expect, it } from 'vitest';
import {
  getOverviewReport,
  pendingLabel,
  periodFromQuery,
  statusBreakdown,
  timeAgo,
  departureDayLabel,
  localToday,
} from '../src/lib/reports';

const BASE = 'http://api.test';
const COOKIE = 'better-auth.session_token=abc.def';
const ORG_ID = '019a0000-0000-7000-8000-000000000001';
const url = `${BASE}/api/v1/organizations/${ORG_ID}/reports/overview?period=7d`;

function respondWith(status: number, body: unknown): typeof fetch {
  return (input, init) => {
    expect(String(input as string)).toBe(url);
    expect(new Headers(init?.headers).get('cookie')).toBe(COOKIE);
    return Promise.resolve(new Response(JSON.stringify(body), { status }));
  };
}

const byStatus = {
  PENDING: 1,
  CONFIRMED: 3,
  CANCELLED: 0,
  COMPLETED: 0,
  NO_SHOW: 0,
  EXPIRED: 0,
};

const report = {
  period: { preset: '7d', from: '2026-12-06', to: '2026-12-12', timezone: 'Asia/Manila' },
  currency: 'PHP',
  bookingsMade: 4,
  byStatus,
  pending: { requestsToAnswer: 1, depositsDue: 0 },
  upcoming: { until: '2026-12-18', bookings: 3, guests: 7 },
  popularServices: [],
  nextDepartures: [],
  recentBookings: [],
};

describe('getOverviewReport', () => {
  it('reads the report for the period', async () => {
    expect(await getOverviewReport(BASE, COOKIE, ORG_ID, '7d', respondWith(200, report))).toEqual({
      state: 'ok',
      report,
    });
  });

  it('keeps revenue when the API sends it', async () => {
    const revenue = { receivedAmount: 500000, refundedAmount: 50000, netAmount: 450000 };
    const result = await getOverviewReport(
      BASE,
      COOKIE,
      ORG_ID,
      '7d',
      respondWith(200, { ...report, revenue }),
    );
    expect(result.state === 'ok' && result.report.revenue).toEqual(revenue);
  });

  it('is signed out without a cookie, without calling the API', async () => {
    const never: typeof fetch = () => {
      throw new Error('called');
    };
    expect(await getOverviewReport(BASE, null, ORG_ID, '7d', never)).toEqual({
      state: 'signed-out',
    });
  });

  it.each([
    [401, 'signed-out'],
    [403, 'forbidden'],
    [404, 'not-found'],
    [500, 'unavailable'],
  ])('maps %i to %s', async (status, state) => {
    expect(await getOverviewReport(BASE, COOKIE, ORG_ID, '7d', respondWith(status, {}))).toEqual({
      state,
    });
  });

  it('is unavailable when the answer is not a report', async () => {
    expect(
      await getOverviewReport(BASE, COOKIE, ORG_ID, '7d', respondWith(200, { bookingsMade: -1 })),
    ).toEqual({ state: 'unavailable' });
  });

  it('is unavailable when the API cannot be reached', async () => {
    const down: typeof fetch = () => Promise.reject(new Error('ECONNREFUSED'));
    expect(await getOverviewReport(BASE, COOKIE, ORG_ID, '7d', down)).toEqual({
      state: 'unavailable',
    });
  });
});

describe('periodFromQuery', () => {
  it('takes a preset and defaults everything else to 30 days', () => {
    expect(periodFromQuery('7d')).toBe('7d');
    expect(periodFromQuery('90d')).toBe('90d');
    expect(periodFromQuery(undefined)).toBe('30d');
    expect(periodFromQuery('365d')).toBe('30d');
    expect(periodFromQuery(['7d', '90d'])).toBe('30d');
  });
});

describe('statusBreakdown', () => {
  it('lists the statuses with bookings in a fixed order, with their share', () => {
    expect(statusBreakdown({ bookingsMade: 4, byStatus })).toEqual([
      { status: 'CONFIRMED', count: 3, percent: 75 },
      { status: 'PENDING', count: 1, percent: 25 },
    ]);
  });

  it('is empty when no bookings were made', () => {
    expect(
      statusBreakdown({ bookingsMade: 0, byStatus: { ...byStatus, PENDING: 0, CONFIRMED: 0 } }),
    ).toEqual([]);
  });
});

describe('timeAgo', () => {
  const now = new Date('2026-12-12T10:00:00Z');
  it('says how long ago, up to a week', () => {
    expect(timeAgo('2026-12-12T09:59:30Z', now)).toBe('just now');
    expect(timeAgo('2026-12-12T09:50:00Z', now)).toBe('10 min ago');
    expect(timeAgo('2026-12-12T07:00:00Z', now)).toBe('3 h ago');
    expect(timeAgo('2026-12-11T09:00:00Z', now)).toBe('yesterday');
    expect(timeAgo('2026-12-08T10:00:00Z', now)).toBe('4 days ago');
    expect(timeAgo('2026-12-01T10:00:00Z', now)).toBeNull();
  });
});

describe('pendingLabel', () => {
  it('names what is waiting', () => {
    expect(pendingLabel({ requestsToAnswer: 3, depositsDue: 2 })).toBe(
      '3 requests to answer · 2 deposits due',
    );
    expect(pendingLabel({ requestsToAnswer: 1, depositsDue: 0 })).toBe('1 request to answer');
    expect(pendingLabel({ requestsToAnswer: 0, depositsDue: 1 })).toBe('1 deposit due');
    expect(pendingLabel({ requestsToAnswer: 0, depositsDue: 0 })).toBe('Nothing waiting');
  });
});

describe('departure days', () => {
  it('gives today in the organization timezone', () => {
    // 20:00 UTC on 18 Dec is already 19 Dec in Manila.
    expect(localToday('Asia/Manila', new Date('2026-12-18T20:00:00Z'))).toBe('2026-12-19');
    expect(localToday('UTC', new Date('2026-12-18T20:00:00Z'))).toBe('2026-12-18');
  });

  it('says Today, else the weekday and day', () => {
    expect(departureDayLabel('2026-12-19', '2026-12-19')).toBe('Today');
    expect(departureDayLabel('2026-12-21', '2026-12-19')).toBe('Mon 21');
  });
});
