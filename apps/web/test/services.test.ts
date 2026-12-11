import type { Service } from '@agova/validation';
import { describe, expect, it } from 'vitest';
import {
  feeCollectionLabel,
  formatDuration,
  formatMoney,
  formatTourDuration,
  tourTypeLabel,
  getService,
  getServices,
} from '../src/lib/services';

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

const neverCalled: typeof fetch = () => Promise.reject(new Error('should not be called'));

const service: Service = {
  id: SERVICE_ID,
  name: 'Tour A',
  description: '',
  status: 'PUBLISHED',
  confirmationMode: 'INSTANT',
  kind: 'TOUR',
  tourType: 'DAY',
  durationMinutes: 480,
  durationDays: null,
  durationNights: null,
  joinerEnabled: true,
  defaultCapacity: 20,
  adultPrice: 140000,
  childPrice: null,
  infantPrice: 0,
  privatePrice: null,
  depositPercent: null,
  departurePeriods: [],
  itinerary: [],
  inclusions: [],
  operatingWeekdays: [1, 2, 3, 4, 5, 6, 7],
  fees: [],
  createdAt: '2026-12-06T00:00:00.000Z',
  updatedAt: '2026-12-06T00:00:00.000Z',
};

describe('getServices', () => {
  const url = `${BASE}/api/v1/organizations/${ORG_ID}/services`;

  it('is signed-out without calling the API when there is no cookie', async () => {
    expect(await getServices(BASE, null, ORG_ID, neverCalled)).toEqual({ state: 'signed-out' });
  });

  it('returns the services', async () => {
    expect(
      await getServices(BASE, COOKIE, ORG_ID, respondWith(url, 200, { services: [service] })),
    ).toEqual({ state: 'ok', services: [service] });
  });

  it.each([
    [401, 'signed-out'],
    [404, 'not-found'],
    [500, 'unavailable'],
  ])('maps %d to %s', async (status, state) => {
    expect(await getServices(BASE, COOKIE, ORG_ID, respondWith(url, status, {}))).toEqual({
      state,
    });
  });

  it('is unavailable when the body does not match the contract', async () => {
    expect(
      await getServices(BASE, COOKIE, ORG_ID, respondWith(url, 200, { services: [{ id: 1 }] })),
    ).toEqual({ state: 'unavailable' });
  });
});

describe('getService', () => {
  const url = `${BASE}/api/v1/organizations/${ORG_ID}/services/${SERVICE_ID}`;

  it('returns the service', async () => {
    expect(
      await getService(BASE, COOKIE, ORG_ID, SERVICE_ID, respondWith(url, 200, { service })),
    ).toEqual({ state: 'ok', service });
  });

  it('is not-found for another organization’s service', async () => {
    expect(await getService(BASE, COOKIE, ORG_ID, SERVICE_ID, respondWith(url, 404, {}))).toEqual({
      state: 'not-found',
    });
  });

  it('is unavailable when the API cannot be reached', async () => {
    const failing: typeof fetch = () => Promise.reject(new Error('ECONNREFUSED'));
    expect(await getService(BASE, COOKIE, ORG_ID, SERVICE_ID, failing)).toEqual({
      state: 'unavailable',
    });
  });
});

describe('formatting', () => {
  it('formats centavos as pesos', () => {
    expect(formatMoney(140050, 'PHP')).toBe('₱1,400.50');
    expect(formatMoney(0, 'PHP')).toBe('₱0.00');
    expect(formatMoney(2500, 'USD')).toBe('$25.00');
    expect(formatMoney(140050, 'not a code')).toBe('not a code 1,400.50');
  });

  it('formats durations in hours and minutes', () => {
    expect(formatDuration(45)).toBe('45 min');
    expect(formatDuration(480)).toBe('8 h');
    expect(formatDuration(510)).toBe('8 h 30 min');
    expect(formatDuration(2880)).toBe('48 h');
  });

  it('formats a package in days and nights, a day tour in hours (ADR-0014)', () => {
    const day = {
      tourType: 'DAY',
      durationMinutes: 480,
      durationDays: null,
      durationNights: null,
    } as const;
    expect(formatTourDuration(day)).toBe('8 h');
    expect(
      formatTourDuration({
        tourType: 'PACKAGE',
        durationMinutes: 4320,
        durationDays: 3,
        durationNights: 2,
      }),
    ).toBe('3 days, 2 nights');
    expect(
      formatTourDuration({
        tourType: 'PACKAGE',
        durationMinutes: 2880,
        durationDays: 2,
        durationNights: 1,
      }),
    ).toBe('2 days, 1 night');
    expect([tourTypeLabel('DAY'), tourTypeLabel('PACKAGE')]).toEqual(['Day tour', 'Package tour']);
  });

  it('names fee collection plainly', () => {
    expect(feeCollectionLabel('PAY_ON_DAY')).toBe('Paid on the day');
  });
});
