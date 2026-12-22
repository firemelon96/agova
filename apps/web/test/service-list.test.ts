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

  it('filters by tour type, who can book, booking and status', () => {
    expect(names({ type: 'package' })).toEqual(['Coron 3-day package']);
    expect(names({ type: 'day' })).not.toContain('Coron 3-day package');
    // A transfer is its own type (ADR-0020).
    const mixed = [row('Tour A'), row('Puerto Princesa to El Nido', { kind: 'TRANSFER' })];
    const pick = (type: ServiceListFilters['type']) =>
      filterServices(mixed, { ...NO_SERVICE_FILTERS, type }).map((s) => s.name);
    expect(pick('transfer')).toEqual(['Puerto Princesa to El Nido']);
    expect(pick('day')).toEqual(['Tour A']);
    expect(names({ who: 'private' })).toEqual(['Private island trip']);
    expect(names({ who: 'both' })).toEqual(['Island hopping Tour A']);
    expect(names({ who: 'joiners' })).toEqual([
      'Coron 3-day package',
      'Sunrise kayak',
      'Sunset cruise',
      'Firefly watching',
    ]);
    expect(names({ booking: 'request' })).toEqual(['Sunrise kayak', 'Firefly watching']);
    expect(names({ status: 'draft' })).toEqual(['Sunset cruise']);
    expect(names({ status: 'archived' })).toEqual(['Firefly watching']);
  });

  it('combines filters', () => {
    expect(names({ q: 'sun', booking: 'instant' })).toEqual(['Sunset cruise']);
    expect(names({ booking: 'request', status: 'published' })).toEqual(['Sunrise kayak']);
  });
});

describe('parseServiceListQuery', () => {
  it('reads the filters and page, trimming the search', () => {
    expect(
      parseServiceListQuery({
        q: '  kayak ',
        type: 'package',
        who: 'both',
        booking: 'request',
        status: 'draft',
        page: '3',
      }),
    ).toEqual({
      filters: { q: 'kayak', type: 'package', who: 'both', booking: 'request', status: 'draft' },
      page: 3,
    });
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
      type: 'day',
      who: 'joiners',
      booking: 'instant',
      status: 'published',
    };
    const href = serviceListHref(base, filters, 2);
    const params = Object.fromEntries(new URL(href, 'http://x').searchParams);
    expect(parseServiceListQuery(params)).toEqual({ filters, page: 2 });
    expect(isFiltered(NO_SERVICE_FILTERS)).toBe(false);
    expect(isFiltered({ ...NO_SERVICE_FILTERS, status: 'draft' })).toBe(true);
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
        { joinerEnabled: true, adultPrice: 160000, privatePrice: 1200000, privateTiers: [] },
        'PHP',
      ),
    ).toMatchObject({ unit: 'per adult' });
    expect(
      priceColumn(
        { joinerEnabled: false, adultPrice: null, privatePrice: 1200000, privateTiers: [] },
        'PHP',
      ),
    ).toMatchObject({ unit: 'per private trip' });
    expect(
      priceColumn(
        { joinerEnabled: true, adultPrice: null, privatePrice: null, privateTiers: [] },
        'PHP',
      ),
    ).toBe(null);
  });
});
