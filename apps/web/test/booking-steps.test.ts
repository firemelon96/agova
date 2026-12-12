import type { Departure, Service } from '@agova/validation';
import { describe, expect, it } from 'vitest';
import {
  bookableServices,
  closedDatesLine,
  dayChoices,
  departureChoice,
  monthRange,
  openDates,
  privateOnly,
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
  tourType: 'DAY' as const,
  durationDays: null,
  joinerEnabled: true,
  adultPrice: 160000,
  privatePrice: 1200000,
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

  it('knows a private-only trip', () => {
    expect(privateOnly(tour)).toBe(false);
    expect(privateOnly({ joinerEnabled: false, adultPrice: 160000 })).toBe(true);
    expect(privateOnly({ joinerEnabled: true, adultPrice: null })).toBe(true);
  });

  it('leaves archived services out, by name', () => {
    const s = (name: string, status: Service['status']) => ({ name, status }) as Service;
    expect(
      bookableServices([s('b', 'PUBLISHED'), s('x', 'ARCHIVED'), s('a', 'DRAFT')]).map(
        (x) => x.name,
      ),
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
