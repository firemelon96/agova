import type { Departure, Service } from '@agova/validation';
import { describe, expect, it } from 'vitest';
import {
  bookableServices,
  closedDatesLine,
  dayChoices,
  departureChoice,
  departureWhen,
  monthRange,
  openDates,
  privateOnly,
  seatCheck,
  seatsLeftLine,
  stepCounter,
  stepProgress,
  tripCardLine,
} from '../src/lib/booking-steps';

const NOW = '2026-12-12T02:00:00.000Z';

function departure(over: Partial<Departure> = {}): Departure {
  return {
    id: '01a24b82-0000-7000-8000-000000000001',
    serviceId: '01a24b82-a828-762d-a6e7-bbcad197f53b',
    serviceName: 'Tour A',
    serviceKind: 'TOUR',
    startsAt: '2026-12-14T05:00:00.000Z',
    localDate: '2026-12-14',
    localTime: '13:00',
    capacity: 20,
    seatsTaken: 18,
    seatsLeft: 2,
    isPrivate: false,
    periodName: null,
    status: 'SCHEDULED',
    closedByPackage: false,
    dateClosed: false,
    ...over,
  };
}

const tour = {
  kind: 'TOUR' as const,
  routeFrom: null,
  routeTo: null,
  tourType: 'DAY' as const,
  durationDays: null,
  joinerEnabled: true,
  adultPrice: 160000,
  privatePrice: 1200000,
  privateTiers: [],
};

describe('steps', () => {
  it('counts the steps and the progress', () => {
    expect(stepCounter('trip')).toBe('Step 1 of 5.');
    expect(stepCounter('guests')).toBe('Step 3 of 5.');
    expect(stepProgress('trip')).toBe(20);
    expect(stepProgress('review')).toBe(100);
  });
});

describe('trips', () => {
  it('describes a trip card', () => {
    expect(tripCardLine(tour, 'PHP')).toBe('Day tour · shared or private · ₱1,600.00 per adult');
    expect(tripCardLine({ ...tour, privatePrice: null }, 'PHP')).toBe(
      'Day tour · shared · ₱1,600.00 per adult',
    );
    expect(
      tripCardLine(
        { ...tour, tourType: 'PACKAGE', durationDays: 3, joinerEnabled: false, adultPrice: null },
        'PHP',
      ),
    ).toBe('Package · 3 days · private only · ₱12,000.00 per group');
  });

  it('describes a transfer card (ADR-0020)', () => {
    const transfer = {
      ...tour,
      kind: 'TRANSFER' as const,
      routeFrom: 'Puerto Princesa',
      routeTo: 'El Nido',
      adultPrice: 70000,
    };
    expect(tripCardLine(transfer, 'PHP')).toBe(
      'Transfer · Puerto Princesa to El Nido · seats or whole vehicle · ₱700.00 per adult',
    );
    expect(tripCardLine({ ...transfer, joinerEnabled: false, adultPrice: null }, 'PHP')).toBe(
      'Transfer · Puerto Princesa to El Nido · whole vehicle only · ₱12,000.00 per group',
    );
  });

  it('knows a private-only trip', () => {
    expect(privateOnly(tour)).toBe(false);
    expect(privateOnly({ joinerEnabled: false, adultPrice: 160000 })).toBe(true);
    expect(privateOnly({ joinerEnabled: true, adultPrice: null })).toBe(true);
  });

  it('leaves out archived services, rentals and rooms, by name', () => {
    const s = (name: string, status: Service['status'], kind: Service['kind'] = 'TOUR') =>
      ({ name, status, kind }) as Service;
    expect(
      bookableServices([
        s('b', 'PUBLISHED', 'TRANSFER'),
        s('x', 'ARCHIVED'),
        s('a', 'DRAFT'),
        s('r', 'PUBLISHED', 'RENTAL'),
        s('h', 'PUBLISHED', 'ACCOMMODATION'),
      ]).map((x) => x.name),
    ).toEqual(['a', 'b']);
  });
});

describe('dates', () => {
  it('keeps a month between today and the latest date', () => {
    expect(monthRange('2026-12', '2026-12-12', '2028-12-01')).toEqual({
      from: '2026-12-12',
      to: '2026-12-31',
    });
    expect(monthRange('2027-02', '2026-12-12', '2028-12-01')).toEqual({
      from: '2027-02-01',
      to: '2027-02-28',
    });
    expect(monthRange('2028-12', '2026-12-12', '2028-12-01')).toEqual({
      from: '2028-12-01',
      to: '2028-12-01',
    });
    expect(monthRange('2026-11', '2026-12-12', '2028-12-01')).toBeNull();
  });

  it('says why a departure cannot be booked', () => {
    expect(departureChoice(departure(), NOW)).toMatchObject({
      open: true,
      status: '2 of 20 seats left',
    });
    const why = (over: Partial<Departure>) => departureChoice(departure(over), NOW).status;
    expect(why({ seatsLeft: 0 })).toBe('Full');
    expect(why({ closedByPackage: true })).toBe('Closed (private trip booked)');
    expect(why({ isPrivate: true })).toBe('Private trip booked');
    expect(why({ isPrivate: true, serviceKind: 'TRANSFER' })).toBe('Whole vehicle booked');
    expect(why({ dateClosed: true })).toBe('Closed');
    expect(why({ status: 'CANCELLED' })).toBe('Cancelled');
    expect(why({ startsAt: '2026-12-12T01:00:00.000Z' })).toBe('Already left');
  });

  it('lists a day in time order and the dates open to book', () => {
    const late = departure({ id: null, startsAt: '2026-12-14T06:00:00.000Z', localTime: '14:00' });
    const early = departure({ startsAt: '2026-12-14T00:00:00.000Z', localTime: '08:00' });
    const full = departure({ localDate: '2026-12-15', seatsLeft: 0 });
    expect(dayChoices([late, early, full], '2026-12-14', NOW).map((c) => c.departure)).toEqual([
      early,
      late,
    ]);
    expect([...openDates([late, early, full], NOW)]).toEqual(['2026-12-14']);
  });

  it('names the closed dates', () => {
    expect(closedDatesLine([])).toBeNull();
    expect(
      closedDatesLine([
        { date: '2026-12-15', note: 'Typhoon' },
        { date: '2026-12-24', note: ' ' },
      ]),
    ).toBe("Closed dates can't be picked: 15 Dec (Typhoon), 24 Dec.");
  });
});

describe('the seats check', () => {
  const before = departure({ seatsTaken: 15, seatsLeft: 5 });
  const shared = (people: number) => ({ people, isPrivate: false });

  it('says when the party fits, and that seats are held only on confirming', () => {
    expect(departureWhen(before)).toBe('Mon, 14 Dec 2026 at 13:00');
    expect(seatCheck(before, before, shared(3), NOW)).toEqual({
      ok: true,
      message:
        '5 seats are free on Mon, 14 Dec 2026 at 13:00. Seats are held only when you confirm.',
    });
  });

  it('refuses a party bigger than the seats left', () => {
    expect(seatCheck(before, before, shared(6), NOW)).toEqual({
      ok: false,
      message:
        'Only 5 seats are left on the 13:00 departure. Go back to change the party or the departure.',
    });
  });

  it('says someone booked meanwhile', () => {
    const now = departure({ seatsTaken: 19, seatsLeft: 1 });
    expect(seatCheck(now, before, shared(3), NOW).message).toBe(
      'Someone booked while you were filling this in. Only 1 seat is left now. Go back to change the party or the departure.',
    );
    const full = departure({ seatsTaken: 20, seatsLeft: 0 });
    expect(seatCheck(full, before, shared(1), NOW)).toMatchObject({ ok: false });
    expect(seatCheck(full, before, shared(1), NOW).message).toMatch(/^Someone booked/);
  });

  it('refuses a departure gone or closed', () => {
    expect(seatCheck(null, before, shared(1), NOW).ok).toBe(false);
    expect(
      seatCheck(departure({ ...before, dateClosed: true }), before, shared(1), NOW).message,
    ).toBe(
      'This departure can no longer be booked (closed). Go back to change the party or the departure.',
    );
  });

  it('needs every seat free for a private trip', () => {
    const empty = departure({ seatsTaken: 0, seatsLeft: 20 });
    expect(seatCheck(empty, empty, { people: 4, isPrivate: true }, NOW)).toMatchObject({
      ok: true,
      message:
        'All 20 seats are free on Mon, 14 Dec 2026 at 13:00. Seats are held only when you confirm.',
    });
    expect(seatCheck(empty, empty, { people: 21, isPrivate: true }, NOW).ok).toBe(false);
    expect(seatCheck(before, before, { people: 4, isPrivate: true }, NOW).message).toMatch(
      /^This departure already has bookings/,
    );
    expect(seatCheck(before, empty, { people: 4, isPrivate: true }, NOW).message).toMatch(
      /^Someone booked/,
    );
  });

  it('names the whole vehicle on a transfer, not a private trip (ADR-0020)', () => {
    const party = { people: 4, isPrivate: true };
    const trip = departure({ ...before, serviceKind: 'TRANSFER' });
    const empty = departure({ ...trip, seatsTaken: 0, seatsLeft: 20 });
    expect(seatCheck(trip, trip, party, NOW).message).toContain(
      'already has bookings. The whole vehicle needs every seat free.',
    );
    expect(seatCheck(trip, empty, party, NOW).message).toContain(
      'filling this in. The whole vehicle needs every seat free.',
    );
    expect(seatCheck(before, before, party, NOW).message).toContain('A private trip needs');
  });

  it('gives the seats left after saving', () => {
    expect(seatsLeftLine({ seatsLeft: 5, capacity: 20, isPrivate: false })).toBe(
      '5 of 20 seats are left on that departure.',
    );
    expect(seatsLeftLine({ seatsLeft: 0, capacity: 12, isPrivate: true })).toBe(
      'The group has every seat on that departure.',
    );
  });
});
