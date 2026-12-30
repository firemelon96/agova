import {
  EMPTY_ORGANIZATION_PROFILE,
  type GuestBookingResponse,
  type PublicCatalogResponse,
} from '@agova/validation';
import { describe, expect, it } from 'vitest';
import { bookingLinkPath } from '../src/lib/booking-link';
import { getGuestBooking, getPublicCatalog, getPublicDepartures } from '../src/lib/public';

const BASE = 'http://api.test';
const IP = '203.0.113.9';

function respondWith(
  expectedUrl: string,
  status: number,
  body: unknown,
  forwardedFor: string | null = IP,
): typeof fetch {
  return (input, init) => {
    expect(String(input as string)).toBe(expectedUrl);
    const headers = new Headers(init?.headers);
    // The guest's address goes on to the API's rate limit; there is never a cookie.
    expect(headers.get('x-forwarded-for')).toBe(forwardedFor);
    expect(headers.get('cookie')).toBeNull();
    return Promise.resolve(new Response(JSON.stringify(body), { status }));
  };
}

const catalog: PublicCatalogResponse = {
  organization: {
    slug: 'island-tours',
    name: 'Island Tours',
    timezone: 'Asia/Manila',
    currency: 'PHP',
    profile: EMPTY_ORGANIZATION_PROFILE,
  },
  services: [
    {
      id: '019a0000-0000-7000-8000-000000000002',
      name: 'Tour A',
      description: '',
      confirmationMode: 'INSTANT',
      durationMinutes: 480,
      kind: 'TOUR',
      routeFrom: null,
      routeTo: null,
      tourType: 'DAY',
      durationDays: null,
      durationNights: null,
      itinerary: [],
      inclusions: [],
      joinerEnabled: true,
      operatingWeekdays: [1, 2, 3, 4, 5, 6, 7],
      closedDates: [],
      adultPrice: 140000,
      childPrice: null,
      infantPrice: null,
      privatePrice: null,
      privateTiers: [],
      depositPercent: null,
      bookableOnline: true,
      fees: [],
      photos: [],
    },
  ],
  rentals: [],
  accommodation: [],
};

describe('getPublicCatalog', () => {
  it('forwards the guest IP and returns the catalog', async () => {
    const result = await getPublicCatalog(
      BASE,
      IP,
      'island-tours',
      respondWith(`${BASE}/api/v1/public/organizations/island-tours`, 200, catalog),
    );
    expect(result).toEqual({ state: 'ok', ...catalog });
  });

  it('sends no X-Forwarded-For when the request had none', async () => {
    const result = await getPublicCatalog(
      BASE,
      null,
      'island-tours-2',
      respondWith(`${BASE}/api/v1/public/organizations/island-tours-2`, 200, catalog, null),
    );
    expect(result.state).toBe('ok');
  });

  it.each([
    [404, {}, 'not-found'],
    [429, {}, 'unavailable'],
    [200, { nope: true }, 'unavailable'],
  ])('maps status %i to %s', async (status, body, state) => {
    const slug = `s-${status}-${state}`;
    const result = await getPublicCatalog(
      BASE,
      IP,
      slug,
      respondWith(`${BASE}/api/v1/public/organizations/${slug}`, status, body),
    );
    expect(result.state).toBe(state);
  });

  it('is unavailable when the API cannot be reached', async () => {
    const result = await getPublicCatalog(BASE, IP, 'down-slug', () =>
      Promise.reject(new Error('ECONNREFUSED')),
    );
    expect(result).toEqual({ state: 'unavailable' });
  });
});

describe('getPublicDepartures', () => {
  it('asks for the range and service', async () => {
    const url = `${BASE}/api/v1/public/organizations/island-tours/departures?from=2026-12-10&to=2026-12-16&serviceId=s1`;
    const result = await getPublicDepartures(
      BASE,
      IP,
      'island-tours',
      { from: '2026-12-10', to: '2026-12-16', serviceId: 's1' },
      respondWith(url, 200, { departures: [], truncated: false }),
    );
    expect(result).toEqual({ state: 'ok', departures: [], truncated: false });
  });
});

describe('getGuestBooking', () => {
  const body: GuestBookingResponse = {
    token: 'tok-en_1',
    booking: {
      reference: 'ABCD2345',
      status: 'CONFIRMED',
      businessName: 'Island Tours',
      serviceName: 'Tour A',
      startsAt: '2026-12-10T00:00:00.000Z',
      localDate: '2026-12-10',
      localTime: '08:00',
      periodName: null,
      routeFrom: null,
      routeTo: null,
      pickupPlace: null,
      dropoffPlace: null,
      travelMinutes: null,
      rental: null,
      stay: null,
      adults: 2,
      children: 0,
      infants: 0,
      isPrivate: false,
      guest: { name: 'Juan', phone: '•••• 4567', email: null },
      currency: 'PHP',
      price: { lines: [], payOnDayAmount: 0, totalAmount: 280000 },
      request: null,
      toPayAmount: 280000,
      deposit: null,
    },
  };

  it('sends the token as t and returns the booking', async () => {
    const result = await getGuestBooking(
      BASE,
      IP,
      'island-tours',
      'ABCD2345',
      'tok-en_1',
      respondWith(
        `${BASE}/api/v1/public/organizations/island-tours/bookings/ABCD2345?t=tok-en_1`,
        200,
        body,
      ),
    );
    expect(result).toEqual({ state: 'ok', ...body });
  });

  it('is not found for a wrong token', async () => {
    const result = await getGuestBooking(
      BASE,
      IP,
      'island-tours',
      'ABCD2345',
      'wrong',
      respondWith(
        `${BASE}/api/v1/public/organizations/island-tours/bookings/ABCD2345?t=wrong`,
        404,
        {},
      ),
    );
    expect(result).toEqual({ state: 'not-found' });
  });
});

describe('bookingLinkPath', () => {
  it('builds the guest link with an encoded token', () => {
    expect(bookingLinkPath('island-tours', 'ABCD2345', 'a+b/c=')).toBe(
      '/b/island-tours/bookings/ABCD2345?t=a%2Bb%2Fc%3D',
    );
  });
});
