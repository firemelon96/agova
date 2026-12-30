import { describe, expect, it } from 'vitest';
import {
  EMPTY_SERVICE_FORM,
  feesToFormValues,
  formatMoneyInput,
  parseMoneyInput,
  serviceFeesFormSchema,
  serviceFormSchema,
  serviceToFormValues,
} from '../src/service-forms';
import { createServiceRequestSchema, type Service } from '../src/services';

describe('parseMoneyInput', () => {
  it.each([
    ['1400', 140000],
    ['1,400.50', 140050],
    ['1400.5', 140050],
    [' 0 ', 0],
    ['0.01', 1],
    ['1,000,000', 100000000],
    ['0.10', 10],
  ])('reads %j as %d centavos', (text, minor) => {
    expect(parseMoneyInput(text)).toBe(minor);
  });

  it('reads an empty field as null', () => {
    expect(parseMoneyInput('  ')).toBeNull();
  });

  it.each(['1.234', '-5', '1,40', '₱100', '1e3', '12,34.5', '.5', '1.', 'abc'])(
    'refuses %j',
    (text) => {
      expect(parseMoneyInput(text)).toBeUndefined();
    },
  );

  it('round-trips with formatMoneyInput', () => {
    for (const minor of [0, 1, 10, 99, 100, 140050, 100000000]) {
      expect(parseMoneyInput(formatMoneyInput(minor))).toBe(minor);
    }
    expect(formatMoneyInput(140000)).toBe('1400');
    expect(formatMoneyInput(140005)).toBe('1400.05');
    expect(formatMoneyInput(null)).toBe('');
  });
});

/** A day tour as the API returns it. */
function tourService(): Service {
  return {
    id: '019a0000-0000-7000-8000-000000000001',
    name: 'Tour A',
    description: 'Lagoons',
    status: 'DRAFT',
    confirmationMode: 'ON_REQUEST',
    kind: 'TOUR',
    routeFrom: null,
    routeTo: null,
    tourType: 'DAY',
    durationMinutes: 510,
    durationDays: null,
    durationNights: null,
    joinerEnabled: true,
    defaultCapacity: 20,
    adultPrice: 140050,
    childPrice: null,
    infantPrice: 0,
    privatePrice: 900000,
    privateTiers: [],
    depositPercent: 30,
    departurePeriods: [],
    itinerary: [],
    inclusions: [],
    operatingWeekdays: [1, 2, 3, 4, 5, 6, 7],
    fees: [
      {
        id: '019a0000-0000-7000-8000-000000000002',
        name: 'Eco fee',
        amount: 40000,
        collection: 'PAY_ON_DAY',
      },
    ],
    rental: null,
    accommodation: null,
    createdAt: '2026-12-06T00:00:00.000Z',
    updatedAt: '2026-12-06T00:00:00.000Z',
  };
}

const filled = {
  ...EMPTY_SERVICE_FORM,
  name: ' Tour A ',
  durationHours: '8',
  durationMinutes: '30',
  defaultCapacity: '20',
  adultPrice: '1,400',
  infantPrice: '0',
};

describe('serviceFormSchema', () => {
  it('produces a valid API request in centavos and minutes', () => {
    const output = serviceFormSchema.parse(filled);
    expect(output).toEqual({
      kind: 'TOUR',
      routeFrom: null,
      routeTo: null,
      name: 'Tour A',
      description: '',
      tourType: 'DAY',
      durationMinutes: 510,
      durationDays: null,
      durationNights: null,
      defaultCapacity: 20,
      joinerEnabled: true,
      adultPrice: 140000,
      childPrice: null,
      infantPrice: 0,
      privatePrice: null,
      privateTiers: [],
      confirmationMode: 'INSTANT',
      depositPercent: null,
      departurePeriods: [],
      itinerary: [],
      inclusions: [],
      operatingWeekdays: [1, 2, 3, 4, 5, 6, 7],
    });
    expect(createServiceRequestSchema.parse(output)).toEqual(output);
  });

  describe('a transfer (ADR-0020)', () => {
    const transfer = {
      ...filled,
      kind: 'TRANSFER' as const,
      routeFrom: ' Puerto Princesa ',
      routeTo: 'El Nido',
    };

    it('sends its route, and never a package, departure periods or a route-less tour', () => {
      const output = serviceFormSchema.parse({
        ...transfer,
        tourType: 'PACKAGE',
        durationDays: '3',
        durationNights: '2',
        departurePeriods: [{ name: 'Morning', startTime: '08:00' }],
      });
      expect(output).toMatchObject({
        kind: 'TRANSFER',
        routeFrom: 'Puerto Princesa',
        routeTo: 'El Nido',
        tourType: 'DAY',
        durationMinutes: 510,
        durationDays: null,
        departurePeriods: [],
        itinerary: [],
        inclusions: [],
      });
      expect(createServiceRequestSchema.parse(output)).toEqual(output);
    });

    it('asks for both ends of the route', () => {
      const result = serviceFormSchema.safeParse({ ...transfer, routeTo: '  ' });
      expect(result.success).toBe(false);
      expect(result.error?.issues.map((i) => [i.path.join('.'), i.message])).toEqual([
        ['routeTo', 'Enter where the transfer ends.'],
      ]);
    });

    it('drops a route typed before choosing a tour', () => {
      const output = serviceFormSchema.parse({ ...filled, routeFrom: 'Somewhere' });
      expect(output).toMatchObject({ kind: 'TOUR', routeFrom: null, routeTo: null });
    });

    it('asks for the whole vehicle price, not a private trip price', () => {
      const result = serviceFormSchema.safeParse({
        ...transfer,
        bookingModes: 'BOTH',
        privatePricing: 'GROUP',
        privatePrice: '',
      });
      expect(result.error?.issues.map((i) => [i.path.join('.'), i.message])).toEqual([
        ['privatePrice', 'Enter the whole vehicle price.'],
      ]);
    });

    it('shows a transfer with its route', () => {
      const values = serviceToFormValues({
        ...tourService(),
        kind: 'TRANSFER',
        routeFrom: 'Puerto Princesa',
        routeTo: 'El Nido',
      });
      expect(values).toMatchObject({
        kind: 'TRANSFER',
        routeFrom: 'Puerto Princesa',
        routeTo: 'El Nido',
      });
    });
  });

  it.each([
    ['30', 30],
    [' 30 % ', 30],
    ['1', 1],
    ['100%', 100],
    ['', null],
  ])('reads the deposit %j as %j', (depositPercent, expected) => {
    expect(serviceFormSchema.parse({ ...filled, depositPercent }).depositPercent).toBe(expected);
  });

  it.each([
    [{ adultPrice: '' }, 'adultPrice', 'Enter a price.'],
    [{ durationHours: '' }, 'durationHours', 'whole hours'],
    [{ childPrice: '12.345' }, 'childPrice', 'such as 1400'],
    [{ privatePrice: '1,000,000.01' }, 'privatePrice', 'too large'],
    [{ durationHours: '0', durationMinutes: '0' }, 'durationHours', 'between 1 minute'],
    [{ durationHours: '169' }, 'durationHours', 'between 1 minute'],
    [{ durationMinutes: '60' }, 'durationMinutes', '0 to 59'],
    [{ durationHours: '1.5' }, 'durationHours', 'whole hours'],
    [{ defaultCapacity: '0' }, 'defaultCapacity', 'at least 1'],
    [{ defaultCapacity: '' }, 'defaultCapacity', 'whole number'],
    [{ depositPercent: '0' }, 'depositPercent', 'at least 1%'],
    [{ depositPercent: '101' }, 'depositPercent', 'at most 100%'],
    [{ depositPercent: '12.5' }, 'depositPercent', 'whole percentage'],
    [{ depositPercent: '-5' }, 'depositPercent', 'whole percentage'],
    [{ depositPercent: '1000' }, 'depositPercent', 'whole percentage'],
  ])('refuses %j', (change, path, message) => {
    const result = serviceFormSchema.safeParse({ ...filled, ...change });
    expect(result.success).toBe(false);
    const issue = result.error?.issues.find((i) => i.path[0] === path);
    expect(issue?.message).toContain(message);
  });

  it('turns a service back into the same form values', () => {
    const service = tourService();
    const values = serviceToFormValues(service);
    expect(values).toMatchObject({
      durationHours: '8',
      durationMinutes: '30',
      adultPrice: '1400.50',
      childPrice: '',
      depositPercent: '30',
    });
    expect(serviceFormSchema.parse(values)).toMatchObject({
      adultPrice: 140050,
      childPrice: null,
      infantPrice: 0,
      privatePrice: 900000,
      durationMinutes: 510,
      depositPercent: 30,
    });
    expect(serviceFeesFormSchema.parse(feesToFormValues(service))).toEqual({
      fees: [{ name: 'Eco fee', amount: 40000, collection: 'PAY_ON_DAY' }],
    });
  });
});

describe('serviceFormSchema for tours (ADR-0014)', () => {
  const pkg = {
    ...filled,
    tourType: 'PACKAGE' as const,
    durationHours: '',
    durationDays: '3',
    durationNights: '2',
    itinerary: [
      {
        title: ' Arrival ',
        description: 'Check in.',
        activities: 'Sunset viewing\n\n Dinner ',
        destinations: 'Las Cabanas',
      },
      { title: 'Island hopping', description: '', activities: '', destinations: '' },
    ],
    inclusions: [{ category: 'MEAL' as const, description: 'Daily breakfast' }],
  };

  it('sends a package with days and nights, numbering its itinerary days in order', () => {
    const output = serviceFormSchema.parse(pkg);
    expect(output).toMatchObject({
      tourType: 'PACKAGE',
      durationMinutes: null,
      durationDays: 3,
      durationNights: 2,
      itinerary: [
        {
          day: 1,
          title: 'Arrival',
          description: 'Check in.',
          activities: ['Sunset viewing', 'Dinner'],
          destinations: ['Las Cabanas'],
        },
        { day: 2, title: 'Island hopping', description: '', activities: [], destinations: [] },
      ],
      inclusions: [{ category: 'MEAL', description: 'Daily breakfast' }],
    });
    expect(createServiceRequestSchema.safeParse(output).success).toBe(true);
  });

  it('clears what a day tour does not use', () => {
    const output = serviceFormSchema.parse({ ...pkg, tourType: 'DAY', durationHours: '8' });
    expect(output).toMatchObject({
      durationMinutes: 510,
      durationDays: null,
      durationNights: null,
      itinerary: [],
      inclusions: [],
    });
  });

  it('sends the prices of the booking modes chosen', () => {
    const prices = { adultPrice: '1400', childPrice: '1000', privatePrice: '9000' };
    expect(serviceFormSchema.parse({ ...filled, ...prices, bookingModes: 'BOTH' })).toMatchObject({
      joinerEnabled: true,
      adultPrice: 140000,
      privatePrice: 900000,
    });
    expect(
      serviceFormSchema.parse({ ...filled, ...prices, bookingModes: 'JOINERS' }),
    ).toMatchObject({ joinerEnabled: true, privatePrice: null });
    expect(
      serviceFormSchema.parse({ ...filled, ...prices, bookingModes: 'PRIVATE' }),
    ).toMatchObject({
      joinerEnabled: false,
      adultPrice: null,
      childPrice: null,
      infantPrice: null,
      privatePrice: 900000,
    });
  });

  it('sends rates by group size in place of the private price', () => {
    const tiers = {
      bookingModes: 'BOTH' as const,
      privatePrice: '9000',
      privatePricing: 'TIERS' as const,
      privateTiers: [
        { upTo: '2', amount: '2,000' },
        { upTo: '4', amount: '3500' },
      ],
    };
    expect(serviceFormSchema.parse({ ...filled, ...tiers })).toMatchObject({
      privatePrice: null,
      privateTiers: [
        { upTo: 2, amount: 200000 },
        { upTo: 4, amount: 350000 },
      ],
    });
    expect(serviceFormSchema.parse({ ...filled, ...tiers, privatePricing: 'GROUP' })).toMatchObject(
      { privatePrice: 900000, privateTiers: [] },
    );
    expect(serviceFormSchema.parse({ ...filled, ...tiers, bookingModes: 'JOINERS' })).toMatchObject(
      { privatePrice: null, privateTiers: [] },
    );
  });

  it('turns rates by group size back into the same form values', () => {
    const values = serviceToFormValues({
      ...serviceFormSchema.parse({
        ...filled,
        bookingModes: 'PRIVATE',
        adultPrice: '',
        infantPrice: '',
        privatePricing: 'TIERS',
        privateTiers: [{ upTo: '2', amount: '2000.50' }],
      }),
      id: '019a0000-0000-7000-8000-000000000001',
      status: 'DRAFT',
      kind: 'TOUR',
      routeFrom: null,
      routeTo: null,
      durationMinutes: 510,
      fees: [],
      rental: null,
      accommodation: null,
      createdAt: '2026-12-06T00:00:00.000Z',
      updatedAt: '2026-12-06T00:00:00.000Z',
    });
    expect(values).toMatchObject({
      bookingModes: 'PRIVATE',
      privatePricing: 'TIERS',
      privateTiers: [{ upTo: '2', amount: '2000.50' }],
    });
  });

  it.each([
    [{ bookingModes: 'BOTH', privatePricing: 'TIERS' }, 'privateTiers', 'Add at least one rate.'],
    [
      {
        bookingModes: 'BOTH',
        privatePricing: 'TIERS',
        privateTiers: [
          { upTo: '4', amount: '3500' },
          { upTo: '2', amount: '2000' },
        ],
      },
      'privateTiers',
      'smallest group up',
    ],
    [
      { bookingModes: 'BOTH', privatePricing: 'TIERS', privateTiers: [{ upTo: '2', amount: '' }] },
      'privateTiers',
      'Enter a price.',
    ],
    [{ bookingModes: 'BOTH' }, 'privatePrice', 'Enter the private trip price.'],
    [{ bookingModes: 'PRIVATE', adultPrice: '' }, 'privatePrice', 'Enter the private trip price.'],
    [{ ...pkg, durationDays: '' }, 'durationDays', 'Enter the number of days.'],
    [{ ...pkg, durationDays: '1' }, 'durationDays', 'A package lasts 2 to 30 days.'],
    [{ ...pkg, durationNights: '4' }, 'durationNights', 'A 3-day package has 2 or 3 nights.'],
    [
      {
        ...pkg,
        durationDays: '2',
        durationNights: '1',
        itinerary: [...pkg.itinerary, pkg.itinerary[1]],
      },
      'itinerary',
      "Day 3 is past the package's 2 days.",
    ],
    [
      {
        departurePeriods: [
          { name: 'Morning', startTime: '08:00' },
          { name: 'morning', startTime: '13:00' },
        ],
      },
      'departurePeriods',
      '"morning" is listed twice.',
    ],
    [{ departurePeriods: [{ name: 'Morning', startTime: '8am' }] }, 'departurePeriods', '24-hour'],
    [
      { ...pkg, itinerary: [{ title: '', description: '', activities: '', destinations: '' }] },
      'itinerary',
      'title',
    ],
  ])('refuses %j', (change, path, message) => {
    const result = serviceFormSchema.safeParse({ ...filled, ...change });
    expect(result.success).toBe(false);
    const issue = result.error?.issues.find((i) => i.path[0] === path);
    expect(issue?.message).toContain(message);
  });

  it('turns a package back into the same form values', () => {
    const output = serviceFormSchema.parse(pkg);
    const service: Service = {
      ...output,
      id: '019a0000-0000-7000-8000-000000000003',
      status: 'DRAFT',
      kind: 'TOUR',
      routeFrom: null,
      routeTo: null,
      durationMinutes: 4320,
      operatingWeekdays: [1, 2, 3, 4, 5, 6, 7],
      fees: [],
      rental: null,
      accommodation: null,
      createdAt: '2026-12-06T00:00:00.000Z',
      updatedAt: '2026-12-06T00:00:00.000Z',
    };
    const values = serviceToFormValues(service);
    expect(values).toMatchObject({
      tourType: 'PACKAGE',
      durationDays: '3',
      durationNights: '2',
      bookingModes: 'JOINERS',
    });
    expect(values.itinerary[0]).toEqual({
      title: 'Arrival',
      description: 'Check in.',
      activities: 'Sunset viewing\nDinner',
      destinations: 'Las Cabanas',
    });
    expect(serviceFormSchema.parse(values)).toEqual(output);
  });
});

describe('serviceFeesFormSchema', () => {
  it('requires a name and an amount for each fee', () => {
    const result = serviceFeesFormSchema.safeParse({
      fees: [{ name: '', amount: '', collection: 'INCLUDED' }],
    });
    expect(result.error?.issues.map((i) => i.message)).toEqual([
      'Enter the fee name.',
      'Enter a price.',
    ]);
  });
});

describe('operating days in the service form (ADR-0015)', () => {
  it('sends the days picked, sorted, and asks for at least one', () => {
    const values = { ...filled, operatingWeekdays: [7, 6] };
    expect(serviceFormSchema.parse(values).operatingWeekdays).toEqual([6, 7]);
    const none = serviceFormSchema.safeParse({ ...values, operatingWeekdays: [] });
    expect(none.error?.issues.find((i) => i.path[0] === 'operatingWeekdays')?.message).toBe(
      'Pick at least one day the tour runs.',
    );
  });
});
