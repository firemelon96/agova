import type { Service } from '@agova/validation';
import { describe, expect, it } from 'vitest';
import {
  feeCollectionLabel,
  formatDuration,
  formatMoney,
  formatTourDuration,
  privatePriceLabel,
  privateTierLabel,
  runsOnLabel,
  bookingModesLabel,
  startingPriceLabel,
  tripCardPrice,
  tourTypeLabel,
  getService,
  getRentalOutages,
  getServicePhotos,
  getServices,
  serviceRoom,
  serviceRoomLabel,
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

describe('getServicePhotos', () => {
  const url = `${BASE}/api/v1/organizations/${ORG_ID}/services/${SERVICE_ID}/photos`;
  const photo = {
    id: '019a0000-0000-7000-8000-000000000009',
    url: 'https://media.example.com/i/019a0000-0000-7000-8000-000000000009.webp',
    width: 2000,
    height: 1333,
  };

  it('returns the photos in order', async () => {
    const result = await getServicePhotos(
      BASE,
      COOKIE,
      ORG_ID,
      SERVICE_ID,
      respondWith(url, 200, { photos: [photo] }),
    );
    expect(result).toEqual({ state: 'ok', photos: [photo] });
  });

  it('maps signed-out, not found and a broken answer', async () => {
    expect(await getServicePhotos(BASE, null, ORG_ID, SERVICE_ID, neverCalled)).toEqual({
      state: 'signed-out',
    });
    const at = (status: number, body: unknown) =>
      getServicePhotos(BASE, COOKIE, ORG_ID, SERVICE_ID, respondWith(url, status, body));
    expect(await at(401, {})).toEqual({ state: 'signed-out' });
    expect(await at(404, {})).toEqual({ state: 'not-found' });
    expect(await at(200, { photos: [{ ...photo, url: 'not a url' }] })).toEqual({
      state: 'unavailable',
    });
  });
});

describe('getRentalOutages', () => {
  const url = `${BASE}/api/v1/organizations/${ORG_ID}/services/${SERVICE_ID}/outages`;
  const outage = {
    id: '019a0000-0000-7000-8000-000000000009',
    serviceId: SERVICE_ID,
    count: 1,
    state: 'NOW',
    startsAt: '2026-12-15T02:00:00.000Z',
    endsAt: null,
    startDate: '2026-12-15',
    lastDate: null,
    note: 'Flat tyre',
  };

  it('returns what is out, and maps signed-out, not found and a broken answer', async () => {
    const at = (status: number, body: unknown) =>
      getRentalOutages(BASE, COOKIE, ORG_ID, SERVICE_ID, respondWith(url, status, body));
    expect(await at(200, { outages: [outage] })).toEqual({ state: 'ok', outages: [outage] });
    expect(await at(401, {})).toEqual({ state: 'signed-out' });
    expect(await at(404, {})).toEqual({ state: 'not-found' });
    expect(await at(200, { outages: [{ ...outage, count: 'one' }] })).toEqual({
      state: 'unavailable',
    });
    expect(await getRentalOutages(BASE, null, ORG_ID, SERVICE_ID, neverCalled)).toEqual({
      state: 'signed-out',
    });
  });
});

const service: Service = {
  id: SERVICE_ID,
  name: 'Tour A',
  description: '',
  status: 'PUBLISHED',
  confirmationMode: 'INSTANT',
  kind: 'TOUR',
  routeFrom: null,
  routeTo: null,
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
  privateTiers: [],
  depositPercent: null,
  departurePeriods: [],
  itinerary: [],
  inclusions: [],
  operatingWeekdays: [1, 2, 3, 4, 5, 6, 7],
  fees: [],
  rental: null,
  accommodation: null,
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
      await getServices(
        BASE,
        COOKIE,
        ORG_ID,
        respondWith(url, 200, { services: [service], serviceLimit: 5, tripsThrough: {} }),
      ),
    ).toEqual({ state: 'ok', services: [service], serviceLimit: 5, tripsThrough: {} });
  });

  it('is unavailable when the answer has no service limit', async () => {
    expect(
      await getServices(BASE, COOKIE, ORG_ID, respondWith(url, 200, { services: [service] })),
    ).toEqual({ state: 'unavailable' });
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
  it('names the days a tour runs: every day, days in a row, or a list', () => {
    expect(runsOnLabel([1, 2, 3, 4, 5, 6, 7])).toBe('every day');
    expect(runsOnLabel([6, 1, 2, 3, 4, 5])).toBe('Mon to Sat');
    expect(runsOnLabel([5, 6, 7])).toBe('Fri to Sun');
    expect(runsOnLabel([1, 3, 5])).toBe('Mon, Wed, Fri');
    expect(runsOnLabel([6, 7])).toBe('Sat, Sun');
    expect(runsOnLabel([7, 1, 2])).toBe('Mon, Tue, Sun');
    expect(runsOnLabel([])).toBe('no days');
  });

  it('prices a tour per adult for joiners, else per private trip', () => {
    const joiners = {
      joinerEnabled: true,
      adultPrice: 160000,
      privatePrice: 1200000,
      privateTiers: [],
    };
    expect(startingPriceLabel(joiners, 'PHP')).toBe('₱1,600.00 per adult');
    const privateOnly = {
      joinerEnabled: false,
      adultPrice: null,
      privatePrice: 1200000,
      privateTiers: [],
    };
    expect(startingPriceLabel(privateOnly, 'PHP')).toBe('₱12,000.00 per private trip');
    expect(startingPriceLabel({ ...privateOnly, privatePrice: null }, 'PHP')).toBe('No price yet');
  });

  it('leads with the lowest rate by group size, as a starting price', () => {
    const tiered = {
      joinerEnabled: false,
      adultPrice: null,
      privatePrice: null,
      privateTiers: [
        { upTo: 2, amount: 200000 },
        { upTo: 4, amount: 350000 },
      ],
    };
    expect(privatePriceLabel(tiered, 'PHP')).toBe('From ₱2,000.00');
    expect(privatePriceLabel({ ...tiered, privatePrice: 900000, privateTiers: [] }, 'PHP')).toBe(
      '₱9,000.00',
    );
    expect(privatePriceLabel({ ...tiered, privateTiers: [] }, 'PHP')).toBeNull();
    expect(startingPriceLabel(tiered, 'PHP')).toBe('From ₱2,000.00 per private trip');
    expect(tripCardPrice(tiered, 'PHP')).toEqual({ amount: 'From ₱2,000.00', unit: 'per group' });
    expect(privateTierLabel(1)).toBe('Up to 1 guest');
    expect(privateTierLabel(4)).toBe('Up to 4 guests');
  });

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

describe('tripCardPrice', () => {
  const trip = { joinerEnabled: true, adultPrice: 180000, privatePrice: 900000, privateTiers: [] };

  it('leads with the adult price for trips people can join', () => {
    expect(tripCardPrice(trip, 'PHP')).toEqual({ amount: 'From ₱1,800.00', unit: 'per adult' });
  });

  it('uses the private price for private-only trips', () => {
    expect(tripCardPrice({ ...trip, joinerEnabled: false }, 'PHP')).toEqual({
      amount: 'From ₱9,000.00',
      unit: 'per group',
    });
    expect(tripCardPrice({ ...trip, adultPrice: null }, 'PHP')).toEqual({
      amount: 'From ₱9,000.00',
      unit: 'per group',
    });
  });

  it('says Free for a zero price, and nothing without a price', () => {
    expect(tripCardPrice({ ...trip, adultPrice: 0 }, 'PHP')).toEqual({
      amount: 'Free',
      unit: null,
    });
    expect(
      tripCardPrice(
        { joinerEnabled: false, adultPrice: null, privatePrice: null, privateTiers: [] },
        'PHP',
      ),
    ).toBeNull();
  });
});

describe('serviceRoom', () => {
  const of = (...statuses: Service['status'][]) => statuses.map((status) => ({ status }));

  it('counts drafts and published services, not archived ones', () => {
    expect(serviceRoom(of('DRAFT', 'PUBLISHED', 'ARCHIVED', 'ARCHIVED'), 5)).toEqual({
      used: 2,
      limit: 5,
      full: false,
    });
    expect(serviceRoomLabel(serviceRoom(of('DRAFT', 'PUBLISHED'), 5))).toBe('2 of 5 services');
  });

  it('is full at the limit, and above it after the limit was lowered', () => {
    expect(serviceRoom(of('DRAFT', 'PUBLISHED', 'PUBLISHED'), 3).full).toBe(true);
    expect(serviceRoom(of('DRAFT', 'PUBLISHED', 'PUBLISHED', 'DRAFT'), 3).full).toBe(true);
    expect(serviceRoomLabel(serviceRoom([], 1))).toBe('0 of 1 service');
    expect(serviceRoom([], 0).full).toBe(true);
  });
});

describe('bookingModesLabel', () => {
  const label = (kind: 'TOUR' | 'TRANSFER', joinerEnabled: boolean, privatePrice: number | null) =>
    bookingModesLabel({ kind, joinerEnabled, privatePrice, privateTiers: [] });

  it('says who can book a tour, and how guests travel on a transfer', () => {
    expect(label('TOUR', true, 900000)).toBe('Joiners and private groups');
    expect(label('TOUR', true, null)).toBe('Joiners');
    expect(label('TOUR', false, 900000)).toBe('Private groups only');
    expect(label('TRANSFER', true, 900000)).toBe('Shared seats and whole vehicle');
    expect(label('TRANSFER', true, null)).toBe('Shared seats');
    expect(label('TRANSFER', false, 900000)).toBe('Whole vehicle only');
  });
});
