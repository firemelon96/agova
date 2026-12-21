import type { PlatformBusiness, PlatformOverview } from '@agova/validation';
import { describe, expect, it } from 'vitest';
import {
  afterSignIn,
  attentionList,
  googleSignInReturn,
  getPlatformOverview,
  lastBookingLabel,
  shortDate,
} from '../src/lib/platform';

const BASE = 'http://api.test';
const COOKIE = 'better-auth.session_token=abc.def';
const url = `${BASE}/api/v1/platform/overview?period=7d`;

function respondWith(status: number, body: unknown): typeof fetch {
  return (input, init) => {
    expect(String(input as string)).toBe(url);
    expect(new Headers(init?.headers).get('cookie')).toBe(COOKIE);
    return Promise.resolve(new Response(JSON.stringify(body), { status }));
  };
}

// Monday 21 December 2026, 10:00 in Manila.
const NOW = new Date('2026-12-21T02:00:00Z');
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();

function business(overrides: Partial<PlatformBusiness> = {}): PlatformBusiness {
  return {
    id: '019a0000-0000-7000-8000-000000000001',
    name: 'El Nido Tours',
    slug: 'el-nido-tours',
    plan: 'BOOKING_PAGE',
    ownerEmail: 'owner@business.example',
    members: 2,
    services: 2,
    serviceLimit: 5,
    bookingsMade: 4,
    lastBookingAt: daysAgo(1),
    gateway: 'LIVE',
    websitePublished: false,
    createdAt: daysAgo(30),
    ...overrides,
  };
}

const overview: PlatformOverview = {
  period: { preset: '7d', since: daysAgo(7), until: NOW.toISOString() },
  totals: {
    businesses: 1,
    byPlan: { BOOKING_PAGE: 1, WEBSITE: 0 },
    newBusinesses: 0,
    members: 2,
    bookingsMade: 4,
    bookingsOnline: 1,
    bookingsByStaff: 3,
    guestsBooked: 9,
    depositsReceived: [{ currency: 'PHP', amount: 60000 }],
  },
  businesses: [business()],
};

describe('getPlatformOverview', () => {
  it('returns the overview for an operator', async () => {
    expect(await getPlatformOverview(BASE, COOKIE, '7d', respondWith(200, overview))).toEqual({
      state: 'ok',
      overview,
    });
  });

  it('maps the API refusals', async () => {
    const at = (status: number) => getPlatformOverview(BASE, COOKIE, '7d', respondWith(status, {}));
    expect(await at(401)).toEqual({ state: 'signed-out' });
    expect(await at(403)).toEqual({ state: 'reauth' });
    expect(await at(404)).toEqual({ state: 'not-found' });
    expect(await at(500)).toEqual({ state: 'unavailable' });
  });

  it('is unavailable on a contract mismatch or a network failure', async () => {
    expect(
      (await getPlatformOverview(BASE, COOKIE, '7d', respondWith(200, { totals: {} }))).state,
    ).toBe('unavailable');
    const failing: typeof fetch = () => Promise.reject(new TypeError('fetch failed'));
    expect((await getPlatformOverview(BASE, COOKIE, '7d', failing)).state).toBe('unavailable');
  });

  it('is signed-out without calling the API when there is no cookie', async () => {
    const neverCalled: typeof fetch = () => Promise.reject(new Error('should not be called'));
    expect(await getPlatformOverview(BASE, null, '7d', neverCalled)).toEqual({
      state: 'signed-out',
    });
  });
});

describe('attentionList', () => {
  it('lists quiet businesses, then test mode, then those at their limit', () => {
    const quiet = business({ name: 'Quiet', lastBookingAt: daysAgo(19) });
    const test = business({ name: 'Test', gateway: 'TEST' });
    const full = business({ name: 'Full', services: 5, serviceLimit: 5 });
    expect(attentionList([full, test, quiet], NOW)).toEqual([
      { business: quiet, reason: 'No booking in 19 days', tag: 'Quiet' },
      { business: test, reason: 'PayMongo still in test mode', tag: 'Test mode' },
      { business: full, reason: '5 of 5 services used', tag: 'At limit' },
    ]);
  });

  it('calls a business with no booking quiet only once it is two weeks old', () => {
    const fresh = business({ lastBookingAt: null, createdAt: daysAgo(3) });
    const old = business({ lastBookingAt: null, createdAt: daysAgo(20) });
    expect(attentionList([fresh], NOW)).toEqual([]);
    expect(attentionList([old], NOW)).toEqual([
      { business: old, reason: 'No booking yet', tag: 'Quiet' },
    ]);
  });

  it('leaves out a business that is fine, and one with a limit of 0', () => {
    expect(attentionList([business(), business({ services: 0, serviceLimit: 0 })], NOW)).toEqual(
      [],
    );
  });
});

describe('dates', () => {
  it('says when the last booking was, in Manila time', () => {
    expect(lastBookingLabel(null, NOW)).toBe('None yet');
    expect(lastBookingLabel('2026-12-21T01:12:00Z', NOW)).toBe('Today, 09:12');
    expect(lastBookingLabel('2026-12-20T03:00:00Z', NOW)).toBe('Yesterday');
    expect(lastBookingLabel('2026-12-02T03:00:00Z', NOW)).toBe('2 Dec');
    expect(lastBookingLabel('2025-11-30T03:00:00Z', NOW)).toBe('30 Nov 2025');
  });

  it('shows a date with its year', () => {
    expect(shortDate('2026-12-15T16:30:00Z')).toBe('16 Dec 2026');
  });
});

describe('afterSignIn', () => {
  it('returns to the dashboard only, never anywhere else', () => {
    expect(afterSignIn('/platform')).toBe('/platform');
    for (const next of [
      undefined,
      '',
      '/start',
      'https://evil.example',
      '//evil.example',
      ['/platform'],
    ]) {
      expect(afterSignIn(next)).toBe('/start');
    }
  });
});

describe('googleSignInReturn', () => {
  it('returns to the dashboard, and keeps it when Google fails', () => {
    expect(googleSignInReturn('/platform')).toEqual({
      callbackURL: '/platform',
      errorCallbackURL: '/sign-in?next=%2Fplatform',
    });
  });

  it('keeps the usual start for anything else', () => {
    for (const next of ['/start', 'https://evil.example', '//evil.example', '']) {
      expect(googleSignInReturn(next)).toEqual({
        callbackURL: '/start',
        errorCallbackURL: '/sign-in',
      });
    }
  });
});
