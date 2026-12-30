import { describe, expect, it } from 'vitest';
import {
  BOOKING_TYPES,
  SERVICE_TYPES,
  bookLinkLabel,
  bookingTypeTab,
  catalogItems,
  coverButtonLabel,
  groupByType,
  kindsOf,
  serviceTypeOf,
  typeFromSlug,
} from '../src/lib/service-types';

// Services by type (owner decisions, 2026-12-22): only the types a business has, in one order.

const tour = (name: string) => ({ name, kind: 'TOUR' as const });
const transfer = (name: string) => ({ name, kind: 'TRANSFER' as const });
const rental = (name: string) => ({ name, kind: 'RENTAL' as const });

describe('groupByType', () => {
  it('groups in the types’ order, leaving out types with no services', () => {
    const groups = groupByType([transfer('Van'), tour('Tour A'), tour('Tour B')]);
    expect(groups.map((g) => g.type.plural)).toEqual(['Tours', 'Transfers']);
    expect(groups[0]?.services.map((s) => s.name)).toEqual(['Tour A', 'Tour B']);
    expect(groupByType([tour('Tour A')]).map((g) => g.type.slug)).toEqual(['tours']);
    expect(groupByType([])).toEqual([]);
  });

  it('names each type for addresses and anchors', () => {
    expect(SERVICE_TYPES.map((t) => t.slug)).toEqual([
      'tours',
      'transfers',
      'rentals',
      'accommodation',
    ]);
    expect(serviceTypeOf('TRANSFER').name).toBe('Transfer');
    expect(serviceTypeOf('RENTAL').plural).toBe('Rentals');
  });

  it('puts rentals after tours and transfers (ADR-0021)', () => {
    expect(groupByType([rental('Scooter'), tour('Tour A')]).map((g) => g.type.slug)).toEqual([
      'tours',
      'rentals',
    ]);
  });
});

describe('the website’s links to what can be booked', () => {
  it('names the one type a business has', () => {
    expect(bookLinkLabel([transfer('Van')])).toBe('Transfers');
    expect(coverButtonLabel([tour('Tour A')])).toBe('See tours and book');
  });

  it('says Book for several types, or none yet', () => {
    expect(bookLinkLabel([tour('Tour A'), transfer('Van')])).toBe('Book');
    expect(coverButtonLabel([tour('Tour A'), transfer('Van')])).toBe('See what to book');
    expect(bookLinkLabel([])).toBe('Book');
  });
});

describe('the bookings type tabs', () => {
  it('lists the kinds a business has, in the types’ order', () => {
    expect(kindsOf([transfer('Van'), tour('Tour A')])).toEqual(['TOUR', 'TRANSFER']);
    expect(kindsOf([])).toEqual([]);
    expect(typeFromSlug('transfers')?.kind).toBe('TRANSFER');
    expect(typeFromSlug('rentals')?.kind).toBe('RENTAL');
    expect(typeFromSlug(undefined)).toBeNull();
  });

  it('opens the asked tab only when the business has several types and sells that one', () => {
    expect(bookingTypeTab('transfers', ['TOUR', 'TRANSFER'])).toBe('TRANSFER');
    expect(bookingTypeTab(undefined, ['TOUR', 'TRANSFER'])).toBeNull();
    expect(bookingTypeTab('nonsense', ['TOUR', 'TRANSFER'])).toBeNull();
    // One type: no tabs, every booking.
    expect(bookingTypeTab('transfers', ['TRANSFER'])).toBeNull();
    expect(bookingTypeTab('tours', ['TRANSFER'])).toBeNull();
  });

  it('gives rentals a tab once staff can book them (ADR-0021 task 8)', () => {
    expect(kindsOf([rental('Scooter'), tour('Tour A')])).toEqual(['TOUR', 'RENTAL']);
    expect(kindsOf([rental('Scooter')])).toEqual(['RENTAL']);
    expect(bookingTypeTab('rentals', kindsOf([rental('Scooter'), tour('Tour A')]))).toBe('RENTAL');
    expect(bookingTypeTab('rentals', kindsOf([rental('Scooter')]))).toBeNull();
    // The departure calendars group tours and transfers only.
    expect(BOOKING_TYPES.map((t) => t.kind)).toEqual(['TOUR', 'TRANSFER']);
  });

  it('says what each type books in the New booking menu', () => {
    expect(BOOKING_TYPES.map((t) => t.bookingHint)).toEqual([
      'Seats on a departure, for one day or a package.',
      'Seats on a scheduled trip, or the whole vehicle.',
    ]);
  });
});

describe('catalogItems', () => {
  it('lists rentals with the services, as their own type', () => {
    const items = catalogItems({
      services: [tour('Tour A')] as never,
      rentals: [{ name: 'Scooter' }] as never,
      accommodation: [{ name: 'Garden room' }] as never,
    });
    expect(groupByType(items).map((g) => g.type.slug)).toEqual([
      'tours',
      'rentals',
      'accommodation',
    ]);
    expect(
      bookLinkLabel(
        catalogItems({ services: [], rentals: [{ name: 'Kayak' }] as never, accommodation: [] }),
      ),
    ).toBe('Rentals');
  });
});

describe('accommodation (ADR-0022)', () => {
  it('is a type of its own, in Bookings too', () => {
    const room = { kind: 'ACCOMMODATION' as const, name: 'Garden room' };
    expect(groupByType([room, tour('Tour A')]).map((g) => g.type.slug)).toEqual([
      'tours',
      'accommodation',
    ]);
    expect(kindsOf([room, tour('Tour A')])).toEqual(['TOUR', 'ACCOMMODATION']);
  });
});
