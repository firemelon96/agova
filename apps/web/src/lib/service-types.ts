import type { ServiceKind } from '@agova/validation';

// Services by type (Services by type board, owner decisions 2026-12-22): every place that groups
// services by type (the dashboard's tabs, the New service menu, the public page's sections) uses
// these types, names and order. Rentals and accommodation come later.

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
}

export const SERVICE_TYPES: readonly ServiceTypeInfo[] = [
  {
    kind: 'TOUR',
    slug: 'tours',
    name: 'Tour',
    plural: 'Tours',
    hint: 'Island hopping, a city tour or a package. Runs at its departure times on the days you pick.',
  },
  {
    kind: 'TRANSFER',
    slug: 'transfers',
    name: 'Transfer',
    plural: 'Transfers',
    hint: 'A van or boat ride from one place to another, on trips you schedule.',
  },
];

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
