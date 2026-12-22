import { describe, expect, it } from 'vitest';
import {
  createServiceRequestSchema,
  storedDurationMinutes,
  tourConfigIssues,
  type TourConfig,
} from '../src/services';

const dayTour: TourConfig = {
  kind: 'TOUR',
  routeFrom: null,
  routeTo: null,
  tourType: 'DAY',
  durationMinutes: 480,
  durationDays: null,
  durationNights: null,
  joinerEnabled: true,
  adultPrice: 160000,
  childPrice: null,
  infantPrice: null,
  privatePrice: null,
  privateTiers: [],
  departurePeriods: [],
  itinerary: [],
  inclusions: [],
};

const packageTour: TourConfig = {
  ...dayTour,
  tourType: 'PACKAGE',
  durationMinutes: null,
  durationDays: 3,
  durationNights: 2,
  itinerary: [
    { day: 1, title: 'Arrival', description: '', activities: [], destinations: ['El Nido'] },
    { day: 3, title: 'Departure', description: '', activities: [], destinations: [] },
  ],
  inclusions: [{ category: 'ACCOMMODATION', description: '2 nights in a beach hotel' }],
};

const messages = (c: TourConfig) => tourConfigIssues(c).map((i) => `${i.path}: ${i.message}`);

describe('tourConfigIssues (ADR-0014)', () => {
  it('accepts a day tour and a package tour', () => {
    expect(tourConfigIssues(dayTour)).toEqual([]);
    expect(tourConfigIssues(packageTour)).toEqual([]);
    expect(tourConfigIssues({ ...packageTour, durationNights: 3 })).toEqual([]);
  });

  it('keeps day tours to minutes, without days, itinerary or inclusions', () => {
    expect(messages({ ...dayTour, durationMinutes: null })).toEqual([
      'durationMinutes: Enter the duration.',
    ]);
    expect(messages({ ...dayTour, durationDays: 2, durationNights: 1 })).toEqual([
      'durationDays: A day tour has no days and nights.',
    ]);
    expect(messages({ ...dayTour, itinerary: packageTour.itinerary })).toEqual([
      'itinerary: A day tour has no day-by-day itinerary.',
    ]);
    expect(messages({ ...dayTour, inclusions: packageTour.inclusions })).toEqual([
      'inclusions: Only package tours list what is included.',
    ]);
  });

  it('needs 2-30 days and as many nights or one fewer on a package', () => {
    expect(messages({ ...packageTour, durationDays: null })).toEqual([
      'durationDays: Enter the number of days.',
    ]);
    expect(messages({ ...packageTour, durationDays: 1, durationNights: 0 })).toEqual([
      'durationDays: A package lasts 2 to 30 days.',
    ]);
    expect(messages({ ...packageTour, durationDays: 31 })).toEqual([
      'durationDays: A package lasts 2 to 30 days.',
    ]);
    expect(messages({ ...packageTour, durationNights: 1 })).toEqual([
      'durationNights: A 3-day package has 2 or 3 nights.',
    ]);
    expect(messages({ ...packageTour, durationNights: null })).toEqual([
      'durationNights: A 3-day package has 2 or 3 nights.',
    ]);
  });

  it('keeps the itinerary within the package, one entry per day', () => {
    const day = packageTour.itinerary[0]!;
    expect(messages({ ...packageTour, itinerary: [{ ...day, day: 4 }] })).toEqual([
      "itinerary: Day 4 is past the package's 3 days.",
    ]);
    expect(messages({ ...packageTour, itinerary: [day, day] })).toEqual([
      'itinerary: Day 1 is listed twice.',
    ]);
  });

  it('offers joiners, a private option, or both', () => {
    expect(tourConfigIssues({ ...dayTour, privatePrice: 900000 })).toEqual([]);
    expect(messages({ ...dayTour, joinerEnabled: false })).toEqual([
      'joinerEnabled: Offer joiners, a private option, or both.',
      'adultPrice: A private-only tour has no per-person prices: remove them.',
    ]);
    expect(messages({ ...dayTour, adultPrice: null })).toEqual([
      'adultPrice: Enter the adult price.',
    ]);
  });

  it('takes rates by group size as a private option, but not with a private price too', () => {
    const tiers = [
      { upTo: 2, amount: 200000 },
      { upTo: 4, amount: 350000 },
    ];
    expect(tourConfigIssues({ ...dayTour, privateTiers: tiers })).toEqual([]);
    expect(
      tourConfigIssues({ ...dayTour, joinerEnabled: false, adultPrice: null, privateTiers: tiers }),
    ).toEqual([]);
    expect(messages({ ...dayTour, privatePrice: 900000, privateTiers: tiers })).toEqual([
      'privateTiers: Use one private price or rates by group size, not both.',
    ]);
  });

  it('lists private rates from the smallest group up', () => {
    const parse = (privateTiers: unknown) =>
      createServiceRequestSchema.safeParse({
        name: 'Tour A',
        durationMinutes: 480,
        defaultCapacity: 10,
        adultPrice: 100000,
        privateTiers,
      });
    expect(
      parse([
        { upTo: 2, amount: 200000 },
        { upTo: 4, amount: 350000 },
      ]).success,
    ).toBe(true);
    expect(
      parse([
        { upTo: 4, amount: 350000 },
        { upTo: 2, amount: 200000 },
      ]).success,
    ).toBe(false);
    expect(
      parse([
        { upTo: 2, amount: 200000 },
        { upTo: 2, amount: 250000 },
      ]).success,
    ).toBe(false);
    expect(parse([{ upTo: 0, amount: 200000 }]).success).toBe(false);
  });

  it('gives a private-only tour no per-person prices (every age is taken)', () => {
    const privateOnly = {
      ...dayTour,
      joinerEnabled: false,
      adultPrice: null,
      privatePrice: 900000,
    };
    expect(tourConfigIssues(privateOnly)).toEqual([]);
    expect(messages({ ...privateOnly, childPrice: 0 })).toEqual([
      'adultPrice: A private-only tour has no per-person prices: remove them.',
    ]);
  });

  it('needs different names and start times for departure periods', () => {
    const morning = { name: 'Morning', startTime: '08:00' };
    expect(
      tourConfigIssues({
        ...dayTour,
        departurePeriods: [morning, { name: 'Afternoon', startTime: '13:00' }],
      }),
    ).toEqual([]);
    expect(
      messages({
        ...dayTour,
        departurePeriods: [morning, { name: 'morning', startTime: '09:00' }],
      }),
    ).toEqual(['departurePeriods: "morning" is listed twice.']);
    expect(
      messages({ ...dayTour, departurePeriods: [morning, { name: 'Early', startTime: '08:00' }] }),
    ).toEqual(['departurePeriods: Two periods start at 08:00. Give each its own time.']);
  });
});

describe('storedDurationMinutes', () => {
  it("keeps a day tour's minutes and derives a package's from its days", () => {
    expect(storedDurationMinutes(dayTour)).toBe(480);
    expect(storedDurationMinutes(packageTour)).toBe(3 * 1440);
  });
});

describe('createServiceRequestSchema with tours', () => {
  const base = { name: 'Tour A', durationMinutes: 480, defaultCapacity: 20, adultPrice: 160000 };

  it('makes an existing-style request a day tour with joiners', () => {
    const parsed = createServiceRequestSchema.parse(base);
    expect(parsed).toMatchObject({
      tourType: 'DAY',
      joinerEnabled: true,
      durationDays: null,
      durationNights: null,
      departurePeriods: [],
      itinerary: [],
      inclusions: [],
    });
  });

  it('accepts a package with its itinerary in day order and periods', () => {
    const parsed = createServiceRequestSchema.parse({
      ...base,
      tourType: 'PACKAGE',
      durationMinutes: null,
      durationDays: 3,
      durationNights: 2,
      departurePeriods: [{ name: ' Morning ', startTime: '08:00' }],
      itinerary: [
        { day: 2, title: 'Island hopping', activities: ['Snorkelling'] },
        { day: 1, title: 'Arrival' },
      ],
      inclusions: [{ category: 'MEAL', description: 'Breakfast daily' }],
    });
    expect(parsed.itinerary.map((d) => d.day)).toEqual([1, 2]);
    expect(parsed.itinerary[1]).toEqual({
      day: 2,
      title: 'Island hopping',
      description: '',
      activities: ['Snorkelling'],
      destinations: [],
    });
    expect(parsed.departurePeriods).toEqual([{ name: 'Morning', startTime: '08:00' }]);
  });

  it('puts the tour rules on their fields', () => {
    const result = createServiceRequestSchema.safeParse({ ...base, tourType: 'PACKAGE' });
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((i) => [i.path[0], i.message])).toEqual([
      ['durationDays', 'Enter the number of days.'],
    ]);
  });

  it('refuses unsafe or empty itinerary and inclusion text', () => {
    const pkg = {
      ...base,
      tourType: 'PACKAGE',
      durationDays: 2,
      durationNights: 1,
    };
    expect(
      createServiceRequestSchema.safeParse({ ...pkg, itinerary: [{ day: 1, title: ' ' }] }).success,
    ).toBe(false);
    expect(
      createServiceRequestSchema.safeParse({
        ...pkg,
        itinerary: [{ day: 1, title: 'A', activities: [''] }],
      }).success,
    ).toBe(false);
    expect(
      createServiceRequestSchema.safeParse({
        ...pkg,
        inclusions: [{ category: 'SPA', description: 'Massage' }],
      }).success,
    ).toBe(false);
    expect(
      createServiceRequestSchema.safeParse({
        ...pkg,
        itinerary: [{ day: 1, title: 'A', description: 'x‮y' }],
      }).success,
    ).toBe(false);
  });
});

const transfer: TourConfig = {
  ...dayTour,
  kind: 'TRANSFER',
  routeFrom: 'Puerto Princesa',
  routeTo: 'El Nido',
  durationMinutes: 330,
  adultPrice: 70000,
  privateTiers: [{ upTo: 6, amount: 650000 }],
};

describe('transfers (ADR-0020)', () => {
  it('accepts a transfer with its route, seats and whole-vehicle rates', () => {
    expect(tourConfigIssues(transfer)).toEqual([]);
    expect(
      tourConfigIssues({ ...transfer, joinerEnabled: false, adultPrice: null, childPrice: null }),
    ).toEqual([]);
  });

  it('needs both ends of the route', () => {
    expect(messages({ ...transfer, routeFrom: null, routeTo: null })).toEqual([
      'routeFrom: Enter where the transfer starts.',
      'routeTo: Enter where the transfer ends.',
    ]);
  });

  it('is never a package and has no departure periods', () => {
    expect(
      messages({ ...transfer, tourType: 'PACKAGE', durationDays: 3, durationNights: 2 }),
    ).toContain('tourType: A transfer is not a package tour.');
    expect(
      messages({ ...transfer, departurePeriods: [{ name: 'Morning', startTime: '07:00' }] }),
    ).toEqual([
      'departurePeriods: A transfer runs on the trips you schedule, not on departure periods.',
    ]);
  });

  it('refuses a route on a tour', () => {
    expect(messages({ ...dayTour, routeFrom: 'Puerto Princesa' })).toEqual([
      'routeFrom: Only a transfer has a route.',
    ]);
  });

  it('creates a tour unless told otherwise, and checks a transfer request', () => {
    const tour = createServiceRequestSchema.parse({
      name: 'Island hopping',
      durationMinutes: 480,
      defaultCapacity: 20,
      adultPrice: 160000,
    });
    expect(tour).toMatchObject({ kind: 'TOUR', routeFrom: null, routeTo: null });

    const base = {
      name: 'Puerto Princesa → El Nido',
      kind: 'TRANSFER',
      durationMinutes: 330,
      defaultCapacity: 12,
      adultPrice: 70000,
    } as const;
    expect(
      createServiceRequestSchema.safeParse({
        ...base,
        routeFrom: ' Puerto Princesa ',
        routeTo: 'El Nido',
      }).data,
    ).toMatchObject({ kind: 'TRANSFER', routeFrom: 'Puerto Princesa', routeTo: 'El Nido' });
    expect(createServiceRequestSchema.safeParse(base).success).toBe(false);
    expect(
      createServiceRequestSchema.safeParse({ ...base, routeFrom: 'A\nB', routeTo: 'El Nido' })
        .success,
    ).toBe(false);
    expect(
      createServiceRequestSchema.safeParse({
        ...base,
        routeFrom: 'x'.repeat(101),
        routeTo: 'El Nido',
      }).success,
    ).toBe(false);
  });
});
