import type {
  DepartureServiceKind,
  PublicCatalogResponse,
  PublicRental,
  PublicService,
  ServiceKind,
} from '@agova/validation';

// Services by type (Services by type board, owner decisions 2026-12-22): every place that groups
// services by type (the dashboard's tabs, the New service menu, the public page's sections, the
// Bookings tabs) uses these types, names and order. Rentals (ADR-0021) and
// accommodation (ADR-0022) are booked for a period, not on a departure: the departure calendars
// group BOOKING_TYPES only.

export interface ServiceTypeInfo {
  kind: ServiceKind;
  /** In addresses and anchors: `?type=tours`, `#transfers`. */
  slug: string;
  /** "Tour". */
  name: string;
  /** "Tours". */
  plural: string;
  /** What the New service menu says of it. */
  hint: string;
  /** What the New booking menu says of it. */
  bookingHint: string;
}

export const SERVICE_TYPES: readonly ServiceTypeInfo[] = [
  {
    kind: 'TOUR',
    slug: 'tours',
    name: 'Tour',
    plural: 'Tours',
    hint: 'Island hopping, a city tour or a package. Runs at its departure times on the days you pick.',
    bookingHint: 'Seats on a departure, for one day or a package.',
  },
  {
    kind: 'TRANSFER',
    slug: 'transfers',
    name: 'Transfer',
    plural: 'Transfers',
    hint: 'A van or boat ride from one place to another, on trips you schedule.',
    bookingHint: 'Seats on a scheduled trip, or the whole vehicle.',
  },
  {
    kind: 'RENTAL',
    slug: 'rentals',
    name: 'Rental',
    plural: 'Rentals',
    hint: 'Scooters, kayaks or gear, rented by the hour or the day.',
    bookingHint: 'Items for some hours or days, picked up and brought back.',
  },
  {
    kind: 'ACCOMMODATION',
    slug: 'accommodation',
    name: 'Accommodation',
    plural: 'Accommodation',
    hint: 'Rooms or cottages, booked by the night from check-in to check-out.',
    bookingHint: 'Rooms for some nights, from check-in to check-out.',
  },
];

/** A type Bookings shows: one booked on a departure or trip. */
export interface BookingTypeInfo extends ServiceTypeInfo {
  kind: DepartureServiceKind;
}

/** The types booked on a departure or trip, in the same order: the departure calendars' groups. */
export const BOOKING_TYPES: readonly BookingTypeInfo[] = SERVICE_TYPES.filter(
  (t): t is BookingTypeInfo => t.kind === 'TOUR' || t.kind === 'TRANSFER',
);

export function serviceTypeOf(kind: ServiceKind): ServiceTypeInfo {
  const found = SERVICE_TYPES.find((t) => t.kind === kind);
  if (!found) throw new Error(`Unknown service kind ${kind}`);
  return found;
}

/**
 * The types these services have, in the types' order, each with its services; a type with none
 * is left out, since not every business sells every type.
 */
export function groupByType<T extends { kind: ServiceKind }>(
  services: readonly T[],
): { type: ServiceTypeInfo; services: T[] }[] {
  return SERVICE_TYPES.map((type) => ({
    type,
    services: services.filter((s) => s.kind === type.kind),
  })).filter((group) => group.services.length > 0);
}

/**
 * The services in Bookings' tabs, Week and Month, and in the trip steps. Accommodation has its own
 * New booking steps and is listed under All; ADR-0022's next step gives it the rest and removes
 * this.
 */
export function bookedInBookings<T extends { kind: ServiceKind }>(services: readonly T[]): T[] {
  return services.filter((s) => s.kind !== 'ACCOMMODATION');
}

/** What guests can book: a service on a departure, or a rental for a period (ADR-0021). */
export type CatalogItem = PublicService | CatalogRental;
type CatalogRental = PublicRental & { kind: 'RENTAL' };

export function isCatalogRental(item: CatalogItem): item is CatalogRental {
  return 'guestsPerUnit' in item;
}

/** Everything the business offers online, its rentals too, to group by type. */
export function catalogItems(
  catalog: Pick<PublicCatalogResponse, 'services' | 'rentals'>,
): CatalogItem[] {
  return [
    ...catalog.services,
    ...catalog.rentals.map((rental) => ({ ...rental, kind: 'RENTAL' as const })),
  ];
}

/**
 * The website header's link to what guests can book: the type's name when the business has one
 * type, "Book" when it has several (owner decision, 2026-12-22).
 */
export function bookLinkLabel(services: readonly { kind: ServiceKind }[]): string {
  const groups = groupByType(services);
  return groups.length === 1 && groups[0] ? groups[0].type.plural : 'Book';
}

/** The website cover's button: "See tours and book", or "See what to book" for several types. */
export function coverButtonLabel(services: readonly { kind: ServiceKind }[]): string {
  const groups = groupByType(services);
  return groups.length === 1 && groups[0]
    ? `See ${groups[0].type.plural.toLowerCase()} and book`
    : 'See what to book';
}

/** The type a `?type=` slug names, or null. */
export function typeFromSlug(slug: string | undefined): ServiceTypeInfo | null {
  return SERVICE_TYPES.find((t) => t.slug === slug) ?? null;
}

/** The kinds Bookings shows for these services, in the types' order. */
export function kindsOf(services: readonly { kind: ServiceKind }[]): ServiceKind[] {
  return SERVICE_TYPES.filter((t) => services.some((s) => s.kind === t.kind)).map((t) => t.kind);
}

/**
 * The type tab Bookings shows (bookings by type, owner decision 2026-12-22): the asked type when
 * the business has more than one type and sells it; otherwise null, every booking (All). A
 * business with one type has no tabs: all its bookings are of that type.
 */
export function bookingTypeTab(
  asked: string | undefined,
  kinds: readonly ServiceKind[],
): ServiceKind | null {
  const type = typeFromSlug(asked);
  return kinds.length > 1 && type && kinds.includes(type.kind) ? type.kind : null;
}
