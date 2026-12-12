import type { BookingDetail, BookingPaymentSummary, Departure, Service } from '@agova/validation';
import { describe, expect, it } from 'vitest';
import {
  awaitingAnswer,
  bookableDepartures,
  bookingStatusLine,
  departureOpenForBooking,
  departureSeatsLine,
  formatInstant,
  getBooking,
  getBookings,
  getRequests,
  partyLabel,
  paymentLabel,
} from '../src/lib/bookings';

const BASE = 'http://api.test';
const COOKIE = 'better-auth.session_token=abc.def';
const ORG_ID = '019a0000-0000-7000-8000-000000000001';
const BOOKING_ID = '019a0000-0000-7000-8000-000000000009';

function respondWith(expectedUrl: string, status: number, body: unknown): typeof fetch {
  return (input, init) => {
    expect(String(input as string)).toBe(expectedUrl);
    expect(new Headers(init?.headers).get('cookie')).toBe(COOKIE);
    return Promise.resolve(new Response(JSON.stringify(body), { status }));
  };
}

const never: typeof fetch = () => Promise.reject(new Error('should not be called'));

function summary(over: Partial<BookingPaymentSummary>): BookingPaymentSummary {
  return {
    amountDue: 100000,
    paidAmount: 0,
    refundedAmount: 0,
    balanceAmount: 100000,
    status: 'UNPAID',
    ...over,
  };
}

const booking: BookingDetail = {
  id: BOOKING_ID,
  reference: 'AGV-7K2M9Q',
  status: 'CONFIRMED',
  holdExpiresAt: null,
  departure: {
    id: '019a0000-0000-7000-8000-000000000004',
    serviceId: '019a0000-0000-7000-8000-000000000003',
    serviceName: 'Tour A',
    startsAt: '2027-03-01T00:00:00.000Z',
    localDate: '2027-03-01',
    localTime: '08:00',
    periodName: null,
  },
  adults: 2,
  children: 0,
  infants: 0,
  isPrivate: false,
  seatsHeld: 2,
  source: 'WALK_IN',
  sourceNote: '',
  guest: { name: 'Ana Cruz', phone: '+63 917 000 0000', email: null },
  notes: '',
  currency: 'PHP',
  price: {
    serviceName: 'Tour A',
    lines: [{ kind: 'ADULT', label: 'Adult', quantity: 2, unitAmount: 50000, amount: 100000 }],
    listPriceAmount: 100000,
    priceAmount: 100000,
    includedFeesAmount: 0,
    payOnDayAmount: 0,
    totalAmount: 100000,
    overrideReason: null,
  },
  depositAmount: null,
  payment: summary({}),
  request: null,
  createdAt: '2027-02-01T00:00:00.000Z',
  createdBy: { id: 'u1', name: 'Owner' },
  history: [
    {
      fromStatus: null,
      toStatus: 'CONFIRMED',
      reason: null,
      changedBy: { id: 'u1', name: 'Owner' },
      at: '2027-02-01T00:00:00.000Z',
    },
  ],
  payments: [],
};

describe('getBookings', () => {
  const url = `${BASE}/api/v1/organizations/${ORG_ID}/bookings?from=2027-03-01&to=2027-03-01`;
  const range = { from: '2027-03-01', to: '2027-03-01' };

  it('is signed-out without a cookie', async () => {
    expect(await getBookings(BASE, null, ORG_ID, range, never)).toEqual({ state: 'signed-out' });
  });

  it('returns the bookings', async () => {
    const { history: _h, payments: _p, ...row } = booking;
    const body = { bookings: [row], truncated: false };
    expect(await getBookings(BASE, COOKIE, ORG_ID, range, respondWith(url, 200, body))).toEqual({
      state: 'ok',
      ...body,
    });
  });

  it.each([
    [401, 'signed-out'],
    [404, 'not-found'],
    [400, 'unavailable'],
  ])('maps %d to %s', async (status, state) => {
    expect(
      await getBookings(BASE, COOKIE, ORG_ID, range, respondWith(url, status, { error: {} })),
    ).toEqual({ state });
  });

  it('is unavailable for a body that does not match the contract', async () => {
    expect(
      await getBookings(BASE, COOKIE, ORG_ID, range, respondWith(url, 200, { bookings: [{}] })),
    ).toEqual({ state: 'unavailable' });
  });
});

describe('getBooking', () => {
  const url = `${BASE}/api/v1/organizations/${ORG_ID}/bookings/${BOOKING_ID}`;

  it('is signed-out without a cookie', async () => {
    expect(await getBooking(BASE, null, ORG_ID, BOOKING_ID, never)).toEqual({
      state: 'signed-out',
    });
  });

  it('returns the booking', async () => {
    expect(
      await getBooking(BASE, COOKIE, ORG_ID, BOOKING_ID, respondWith(url, 200, { booking })),
    ).toEqual({ state: 'ok', booking });
  });

  it.each([
    [401, 'signed-out'],
    [404, 'not-found'],
    [500, 'unavailable'],
  ])('maps %d to %s', async (status, state) => {
    expect(
      await getBooking(BASE, COOKIE, ORG_ID, BOOKING_ID, respondWith(url, status, {})),
    ).toEqual({ state });
  });

  it('is unavailable when the API cannot be reached', async () => {
    const down: typeof fetch = () => Promise.reject(new TypeError('fetch failed'));
    expect(await getBooking(BASE, COOKIE, ORG_ID, BOOKING_ID, down)).toEqual({
      state: 'unavailable',
    });
  });
});

describe('paymentLabel', () => {
  it.each([
    [summary({}), 'Unpaid'],
    [summary({ paidAmount: 30000, balanceAmount: 70000, status: 'PARTIAL' }), 'Partly paid'],
    [summary({ paidAmount: 100000, balanceAmount: 0, status: 'PAID' }), 'Paid'],
    [summary({ paidAmount: 120000, balanceAmount: -20000, status: 'OVERPAID' }), 'Overpaid'],
    // Cancelled: nothing is due any more.
    [summary({ amountDue: 0, balanceAmount: 0, status: 'PAID' }), 'Nothing owed'],
    [
      summary({ amountDue: 0, paidAmount: 30000, balanceAmount: -30000, status: 'OVERPAID' }),
      'Refund due',
    ],
    [
      summary({
        amountDue: 0,
        paidAmount: 30000,
        refundedAmount: 30000,
        balanceAmount: 0,
        status: 'PAID',
      }),
      'Refunded',
    ],
  ])('labels %o as %s', (s, label) => {
    expect(paymentLabel(s).label).toBe(label);
  });
});

describe('partyLabel', () => {
  it('names only the groups that are there, in the singular for one', () => {
    expect(partyLabel({ adults: 1, children: 0, infants: 0 })).toBe('1 adult');
    expect(partyLabel({ adults: 2, children: 1, infants: 2 })).toBe('2 adults, 1 child, 2 infants');
  });
});

describe('formatInstant', () => {
  it("shows the instant in the organization's timezone", () => {
    expect(formatInstant('2026-12-06T01:30:00.000Z', 'Asia/Manila')).toBe('6 Dec 2026, 09:30');
  });
});

describe('getRequests (ADR-0004 decision 3)', () => {
  const url = `${BASE}/api/v1/organizations/${ORG_ID}/bookings/requests`;

  it('returns the waiting requests, or says why not', async () => {
    const { history: _h, payments: _p, ...row } = booking;
    const waiting = {
      ...row,
      status: 'PENDING' as const,
      holdExpiresAt: '2027-03-01T02:00:00.000Z',
      request: { approvedAt: null, approvedBy: null },
    };
    const body = { bookings: [waiting], truncated: false };
    expect(await getRequests(BASE, COOKIE, ORG_ID, respondWith(url, 200, body))).toEqual({
      state: 'ok',
      ...body,
    });
    expect(await getRequests(BASE, null, ORG_ID, never)).toEqual({ state: 'signed-out' });
    expect(await getRequests(BASE, COOKIE, ORG_ID, respondWith(url, 404, {}))).toEqual({
      state: 'not-found',
    });
    expect(await getRequests(BASE, COOKIE, ORG_ID, respondWith(url, 200, { x: 1 }))).toEqual({
      state: 'unavailable',
    });
  });
});

describe('departureOpenForBooking', () => {
  const now = '2026-12-08T00:00:00.000Z';
  const open = {
    status: 'SCHEDULED',
    startsAt: '2026-12-09T00:00:00.000Z',
    isPrivate: false,
    closedByPackage: false,
    dateClosed: false,
    seatsLeft: 4,
  } as const;
  it('is open while scheduled, upcoming, shared, not closed by a package, with a seat', () => {
    expect(departureOpenForBooking(open, now)).toBe(true);
    for (const change of [
      { status: 'CANCELLED' as const },
      { startsAt: now },
      { isPrivate: true },
      { closedByPackage: true },
      { dateClosed: true },
      { seatsLeft: 0 },
    ]) {
      expect(departureOpenForBooking({ ...open, ...change }, now)).toBe(false);
    }
  });
});

describe('bookableDepartures', () => {
  const now = '2026-12-09T03:00:00.000Z';
  function service(id: string, status: Service['status'] = 'PUBLISHED'): Service {
    return {
      id,
      name: `Tour ${id}`,
      description: '',
      status,
      confirmationMode: 'INSTANT',
      kind: 'TOUR',
      tourType: 'DAY',
      durationMinutes: 480,
      durationDays: null,
      durationNights: null,
      joinerEnabled: true,
      defaultCapacity: 10,
      adultPrice: 140000,
      childPrice: null,
      infantPrice: null,
      privatePrice: null,
      depositPercent: null,
      departurePeriods: [],
      itinerary: [],
      inclusions: [],
      operatingWeekdays: [1, 2, 3, 4, 5, 6, 7],
      fees: [],
      createdAt: now,
      updatedAt: now,
    };
  }
  function departure(id: string | null, over: Partial<Departure> = {}): Departure {
    return {
      id,
      serviceId: 'open',
      serviceName: 'Tour open',
      startsAt: '2026-12-09T08:00:00.000Z',
      localDate: '2026-12-09',
      localTime: '16:00',
      capacity: 10,
      seatsTaken: 2,
      seatsLeft: 8,
      isPrivate: false,
      periodName: null,
      closedByPackage: false,
      dateClosed: false,
      status: 'SCHEDULED',
      ...over,
    };
  }

  it('keeps scheduled future departures and open dates with seats, of services not archived', () => {
    const services = [service('open'), service('draft', 'DRAFT'), service('old', 'ARCHIVED')];
    const result = bookableDepartures(
      [
        departure('ok'),
        departure('draft', { serviceId: 'draft' }),
        departure('archived', { serviceId: 'old' }),
        departure('unknown', { serviceId: 'missing' }),
        departure('started', { startsAt: now }),
        departure('cancelled', { status: 'CANCELLED' }),
        departure('private', { isPrivate: true }),
        departure('full', { seatsLeft: 0 }),
        departure('closed', { closedByPackage: true }),
        departure('date-closed', { dateClosed: true }),
        departure(null),
      ],
      services,
      now,
    );
    expect(result.map((b) => [b.departure.id, b.service.id])).toEqual([
      ['ok', 'open'],
      ['draft', 'draft'],
      // An open date without a departure (ADR-0015): booked by its start.
      [null, 'open'],
    ]);
  });
});

describe('the calendar preview', () => {
  const base = { status: 'PENDING' as const, request: null, holdExpiresAt: null };
  const asked = { approvedAt: null, approvedBy: null };

  it('says when a request waits for an answer, and when a deposit is due', () => {
    expect(
      bookingStatusLine(
        { ...base, request: asked, holdExpiresAt: '2026-12-12T10:00:00.000Z' },
        'Asia/Manila',
      ),
    ).toBe('Pending · waiting for your answer');
    expect(awaitingAnswer({ ...base, request: asked })).toBe(true);
    expect(
      bookingStatusLine({ ...base, holdExpiresAt: '2026-12-12T10:00:00.000Z' }, 'Asia/Manila'),
    ).toBe('Pending · deposit due by 12 Dec 2026, 18:00');
    expect(
      bookingStatusLine(
        {
          ...base,
          request: { approvedAt: '2026-12-12T01:00:00.000Z', approvedBy: null },
          holdExpiresAt: '2026-12-12T10:00:00.000Z',
        },
        'Asia/Manila',
      ),
    ).toBe('Pending · deposit due by 12 Dec 2026, 18:00');
    expect(bookingStatusLine({ ...base, status: 'CONFIRMED' }, 'Asia/Manila')).toBe('Confirmed');
    expect(awaitingAnswer({ status: 'CONFIRMED', request: asked })).toBe(false);
  });

  it("gives the departure's seats, counting this booking when it holds seats", () => {
    const seats = { capacity: 20, seatsTaken: 18 };
    expect(departureSeatsLine(seats, { status: 'PENDING', isPrivate: false })).toBe(
      '18 of 20 seats taken, this booking included',
    );
    expect(departureSeatsLine(seats, { status: 'CANCELLED', isPrivate: false })).toBe(
      '18 of 20 seats taken',
    );
    expect(departureSeatsLine(seats, { status: 'CONFIRMED', isPrivate: true })).toBe(
      'Private: the group has all 20 seats',
    );
  });
});
