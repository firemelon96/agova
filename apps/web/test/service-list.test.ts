import { describe, expect, it } from 'vitest';
import {
  NO_SERVICE_FILTERS,
  filterServices,
  isFiltered,
  parseServiceListQuery,
  periodsLabel,
  priceColumn,
  runsOnColumn,
  serviceListHref,
  shownTab,
  tabHref,
  tripsThroughLabel,
  whoCanBook,
  type ServiceListFilters,
} from '../src/lib/service-list';

type Row = Parameters<typeof filterServices>[0][number];

const row = (name: string, over: Partial<Row> = {}): Row => ({
  name,
  kind: 'TOUR',
  tourType: 'DAY',
  joinerEnabled: true,
  privatePrice: null,
  privateTiers: [],
  confirmationMode: 'INSTANT',
  status: 'PUBLISHED',
  ...over,
});

const services: Row[] = [
  row('Sunset cruise', { status: 'DRAFT' }),
  row('Island hopping Tour A', { privatePrice: 1200000 }),
  row('Coron 3-day package', { tourType: 'PACKAGE' }),
  row('Private island trip', { joinerEnabled: false, privatePrice: 1200000 }),
  row('Firefly watching', { confirmationMode: 'ON_REQUEST', status: 'ARCHIVED' }),
  row('Sunrise kayak', { confirmationMode: 'ON_REQUEST' }),
];

const names = (filters: Partial<ServiceListFilters>) =>
  filterServices(services, { ...NO_SERVICE_FILTERS, ...filters }).map((s) => s.name);

describe('filterServices', () => {
  it('lists published, then drafts, then archived, otherwise in the order given', () => {
    expect(names({})).toEqual([
      'Island hopping Tour A',
      'Coron 3-day package',
      'Private island trip',
      'Sunrise kayak',
      'Sunset cruise',
      'Firefly watching',
    ]);
  });

  it('searches names, ignoring case', () => {
    expect(names({ q: 'SUN' })).toEqual(['Sunrise kayak', 'Sunset cruise']);
    expect(names({ q: 'nothing like it' })).toEqual([]);
  });

  it('filters by tab, tour type, who can book, booking and status', () => {
    expect(names({ type: 'tours', tour: 'package' })).toEqual(['Coron 3-day package']);
    expect(names({ type: 'tours', tour: 'day' })).not.toContain('Coron 3-day package');
    // A transfer has its own tab (Services by type board).
    const mixed = [row('Tour A'), row('Puerto Princesa to El Nido', { kind: 'TRANSFER' })];
    const pick = (filters: Partial<ServiceListFilters>) =>
      filterServices(mixed, { ...NO_SERVICE_FILTERS, ...filters }).map((s) => s.name);
    expect(pick({ type: 'transfers' })).toEqual(['Puerto Princesa to El Nido']);
    expect(pick({ type: 'tours' })).toEqual(['Tour A']);
    expect(pick({})).toHaveLength(2);
    // The tour type applies on the Tours tab only.
    expect(pick({ type: 'transfers', tour: 'package' })).toEqual(['Puerto Princesa to El Nido']);
    expect(names({ type: 'tours', who: 'private' })).toEqual(['Private island trip']);
    expect(names({ type: 'tours', who: 'both' })).toEqual(['Island hopping Tour A']);
    // All has the search and status only: a type's filters don't apply there.
    expect(names({ who: 'private' })).toHaveLength(names({}).length);
    expect(names({ type: 'tours', who: 'joiners' })).toEqual([
      'Coron 3-day package',
      'Sunrise kayak',
      'Sunset cruise',
      'Firefly watching',
    ]);
    expect(names({ type: 'tours', booking: 'request' })).toEqual([
      'Sunrise kayak',
      'Firefly watching',
    ]);
    expect(names({ status: 'draft' })).toEqual(['Sunset cruise']);
    expect(names({ status: 'archived' })).toEqual(['Firefly watching']);
  });

  it('combines filters', () => {
    expect(names({ type: 'tours', q: 'sun', booking: 'instant' })).toEqual(['Sunset cruise']);
    expect(names({ type: 'tours', booking: 'request', status: 'published' })).toEqual([
      'Sunrise kayak',
    ]);
  });
});

describe('parseServiceListQuery', () => {
  it('reads the filters and page, trimming the search', () => {
    expect(
      parseServiceListQuery({
        q: '  kayak ',
        type: 'tours',
        tour: 'package',
        who: 'both',
        booking: 'request',
        status: 'draft',
        page: '3',
      }),
    ).toEqual({
      filters: {
        q: 'kayak',
        type: 'tours',
        tour: 'package',
        who: 'both',
        booking: 'request',
        status: 'draft',
      },
      page: 3,
    });
  });

  it('opens links from before the tabs on the matching tab', () => {
    expect(parseServiceListQuery({ type: 'package' }).filters).toMatchObject({
      type: 'tours',
      tour: 'package',
    });
    expect(parseServiceListQuery({ type: 'day' }).filters).toMatchObject({
      type: 'tours',
      tour: 'day',
    });
    expect(parseServiceListQuery({ type: 'transfer' }).filters.type).toBe('transfers');
  });

  it('treats anything unknown as no filter and page 1', () => {
    expect(
      parseServiceListQuery({
        type: 'boat',
        who: ['x', 'y'],
        status: 'PUBLISHED',
        page: '-2',
      }),
    ).toEqual({ filters: NO_SERVICE_FILTERS, page: 1 });
    expect(parseServiceListQuery({ page: '1.5' }).page).toBe(1);
    expect(parseServiceListQuery({ q: 'x'.repeat(300) }).filters.q).toHaveLength(100);
  });

  it('round-trips through the address, leaving defaults out', () => {
    const base = '/o/1/services';
    expect(serviceListHref(base, NO_SERVICE_FILTERS)).toBe(base);
    const filters: ServiceListFilters = {
      q: 'tour a',
      type: 'tours',
      tour: 'day',
      who: 'joiners',
      booking: 'instant',
      status: 'published',
    };
    const href = serviceListHref(base, filters, 2);
    const params = Object.fromEntries(new URL(href, 'http://x').searchParams);
    expect(parseServiceListQuery(params)).toEqual({ filters, page: 2 });
    expect(isFiltered(NO_SERVICE_FILTERS)).toBe(false);
    expect(isFiltered({ ...NO_SERVICE_FILTERS, status: 'draft' })).toBe(true);
    // A tab alone is not a filter; a type's filter on All doesn't count.
    expect(isFiltered({ ...NO_SERVICE_FILTERS, type: 'transfers' })).toBe(false);
    expect(isFiltered({ ...NO_SERVICE_FILTERS, who: 'private' })).toBe(false);
    // On All, a type's filters stay out of the address.
    expect(serviceListHref(base, { ...NO_SERVICE_FILTERS, who: 'private', tour: 'day' })).toBe(
      base,
    );
  });
});

describe('type tabs (Services by type board)', () => {
  const tours = [row('Tour A'), row('Tour B')];
  const both = [...tours, row('Van', { kind: 'TRANSFER' })];

  it("shows a one-type business that type's table, whatever was asked", () => {
    expect(shownTab('all', tours)).toBe('tours');
    expect(shownTab('transfers', tours)).toBe('tours');
    expect(shownTab('all', [row('Van', { kind: 'TRANSFER' })])).toBe('transfers');
  });

  it('shows the tab asked for when the business has that type, else All', () => {
    expect(shownTab('transfers', both)).toBe('transfers');
    expect(shownTab('tours', both)).toBe('tours');
    expect(shownTab('all', both)).toBe('all');
  });

  it("keeps the search and status on a tab's link, and drops the other tab's filters", () => {
    const base = '/o/1/services';
    const filters: ServiceListFilters = {
      ...NO_SERVICE_FILTERS,
      q: 'van',
      type: 'tours',
      tour: 'package',
      who: 'private',
      status: 'draft',
    };
    expect(tabHref(base, filters, 'transfers')).toBe(`${base}?q=van&type=transfers&status=draft`);
    expect(tabHref(base, filters, 'all')).toBe(`${base}?q=van&status=draft`);
  });

  it("says how far a transfer's trips are scheduled", () => {
    expect(tripsThroughLabel('2027-01-31')).toBe('Trips through 31 Jan 2027');
    expect(tripsThroughLabel(undefined)).toBe('No trips scheduled');
  });
});

describe('the table columns', () => {
  it('names who can book', () => {
    expect(whoCanBook({ joinerEnabled: true, privatePrice: null, privateTiers: [] })).toBe(
      'joiners',
    );
    expect(whoCanBook({ joinerEnabled: true, privatePrice: 100, privateTiers: [] })).toBe('both');
    expect(whoCanBook({ joinerEnabled: false, privatePrice: 100, privateTiers: [] })).toBe(
      'private',
    );
    const tiers = [{ upTo: 2, amount: 200000 }];
    expect(whoCanBook({ joinerEnabled: true, privatePrice: null, privateTiers: tiers })).toBe(
      'both',
    );
  });

  it('says the start times and the days', () => {
    expect(periodsLabel({ kind: 'TOUR', departurePeriods: [] })).toBe('Scheduled by start time');
    expect(periodsLabel({ kind: 'TRANSFER', departurePeriods: [] })).toBe('Scheduled trips');
    expect(
      periodsLabel({
        kind: 'TOUR',
        departurePeriods: [
          { name: 'Morning', startTime: '08:00' },
          { name: 'Afternoon', startTime: '13:00' },
        ],
      }),
    ).toBe('Morning 08:00, Afternoon 13:00');
    expect(runsOnColumn([1, 2, 3, 4, 5, 6, 7])).toBe('Every day');
    expect(runsOnColumn([1, 2, 3, 4, 5, 6])).toBe('Mon to Sat');
  });

  it('prices joiners per adult, else per private trip', () => {
    expect(
      priceColumn(
        {
          kind: 'TOUR',
          joinerEnabled: true,
          adultPrice: 160000,
          privatePrice: 1200000,
          privateTiers: [],
        },
        'PHP',
      ),
    ).toMatchObject({ unit: 'per adult' });
    expect(
      priceColumn(
        {
          kind: 'TOUR',
          joinerEnabled: false,
          adultPrice: null,
          privatePrice: 1200000,
          privateTiers: [],
        },
        'PHP',
      ),
    ).toMatchObject({ unit: 'per private trip' });
    expect(
      priceColumn(
        {
          kind: 'TOUR',
          joinerEnabled: true,
          adultPrice: null,
          privatePrice: null,
          privateTiers: [],
        },
        'PHP',
      ),
    ).toBe(null);
    // A transfer sells seats and the whole vehicle (ADR-0020).
    expect(
      priceColumn(
        {
          kind: 'TRANSFER',
          joinerEnabled: true,
          adultPrice: 70000,
          privatePrice: null,
          privateTiers: [],
        },
        'PHP',
      ),
    ).toMatchObject({ unit: 'per seat' });
    expect(
      priceColumn(
        {
          kind: 'TRANSFER',
          joinerEnabled: false,
          adultPrice: null,
          privatePrice: 600000,
          privateTiers: [],
        },
        'PHP',
      ),
    ).toMatchObject({ unit: 'whole vehicle' });
  });
});
