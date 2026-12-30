import {
  hasPrivateOption,
  type AccommodationSettings,
  type RentalSettings,
  type Service,
  type ServiceKind,
  type ServiceStatus,
} from '@agova/validation';
import { formatMoney, privatePriceLabel, runsOnLabel } from './services';

// The Services page's table (wireframes canvas, "Services" board; owner request 2026-12-15):
// type tabs (Services by type board, owner decisions 2026-12-22), search, each tab's filters and
// pages over the business's services. A business has at most
// SERVICES_PER_ORGANIZATION_MAX of them, so the page loads them all and filters here.

/** Services on one page of the table. */
export const SERVICES_PAGE_SIZE = 10;

/** The type tab: every service, or one type's. Shown only for the types a business has. */
export type TypeTab = 'all' | 'tours' | 'transfers' | 'rentals' | 'accommodation';
/** How a rental can be rented, on the Rentals tab (ServicesRentals board). */
export type RentedByFilter = 'all' | 'hour' | 'day';
/** Day or package, on the Tours tab. */
export type TourTypeFilter = 'all' | 'day' | 'package';
export type WhoFilter = 'all' | 'joiners' | 'private' | 'both';
export type BookingFilter = 'all' | 'instant' | 'request';
export type StatusFilter = 'all' | 'published' | 'draft' | 'archived';

export interface ServiceListFilters {
  q: string;
  type: TypeTab;
  /** Only on the Tours tab. */
  tour: TourTypeFilter;
  /** Only on a type's tab: All shows search and status (Services by type board). */
  who: WhoFilter;
  /** On the Tours and Transfers tabs. */
  booking: BookingFilter;
  /** Only on the Rentals tab. */
  by: RentedByFilter;
  status: StatusFilter;
}

export const NO_SERVICE_FILTERS: ServiceListFilters = {
  q: '',
  type: 'all',
  tour: 'all',
  who: 'all',
  booking: 'all',
  by: 'all',
  status: 'all',
};

const SEARCH_MAX_LENGTH = 100;

const pick = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T =>
  typeof value === 'string' && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : fallback;

const first = (value: string | string[] | undefined): string | undefined =>
  Array.isArray(value) ? value[0] : value;

/** The filters and page from the address. Anything unknown means "all" (or page 1). */
export function parseServiceListQuery(params: Record<string, string | string[] | undefined>): {
  filters: ServiceListFilters;
  page: number;
} {
  const q = (first(params.q) ?? '').trim().slice(0, SEARCH_MAX_LENGTH);
  const page = Number(first(params.page));
  // Links from before the tabs: ?type=day, package or transfer.
  const asked = first(params.type);
  const legacyTour = asked === 'day' || asked === 'package' ? asked : null;
  return {
    filters: {
      q,
      type: legacyTour
        ? 'tours'
        : asked === 'transfer'
          ? 'transfers'
          : pick(asked, ['tours', 'transfers', 'rentals', 'accommodation'], 'all'),
      tour: legacyTour ?? pick(first(params.tour), ['day', 'package'], 'all'),
      who: pick(first(params.who), ['joiners', 'private', 'both'], 'all'),
      booking: pick(first(params.booking), ['instant', 'request'], 'all'),
      by: pick(first(params.by), ['hour', 'day'], 'all'),
      status: pick(first(params.status), ['published', 'draft', 'archived'], 'all'),
    },
    page: Number.isInteger(page) && page >= 1 ? page : 1,
  };
}

/** The address of the table with these filters and page; defaults are left out. */
export function serviceListHref(base: string, filters: ServiceListFilters, page = 1): string {
  const query = new URLSearchParams();
  if (filters.q) query.set('q', filters.q);
  if (filters.type !== 'all') query.set('type', filters.type);
  if (filters.type === 'tours' && filters.tour !== 'all') query.set('tour', filters.tour);
  if (departureTab(filters.type) && filters.who !== 'all') query.set('who', filters.who);
  if (departureTab(filters.type) && filters.booking !== 'all') {
    query.set('booking', filters.booking);
  }
  if (filters.type === 'rentals' && filters.by !== 'all') query.set('by', filters.by);
  if (filters.status !== 'all') query.set('status', filters.status);
  if (page > 1) query.set('page', String(page));
  const search = query.toString();
  return search ? `${base}?${search}` : base;
}

/** The Tours and Transfers tabs, whose filters say who can book and how. */
function departureTab(type: TypeTab): boolean {
  return type === 'tours' || type === 'transfers';
}

/** Whether any filter or the search is set; the tab is not a filter. */
export function isFiltered(filters: ServiceListFilters): boolean {
  return (
    filters.q !== '' ||
    (filters.type === 'tours' && filters.tour !== 'all') ||
    (departureTab(filters.type) && (filters.who !== 'all' || filters.booking !== 'all')) ||
    (filters.type === 'rentals' && filters.by !== 'all') ||
    filters.status !== 'all'
  );
}

/**
 * The tab the table shows. A business with one type has no tabs and sees that type's table; a
 * tab for a type it has none of falls back to All.
 */
export function shownTab(
  asked: TypeTab,
  services: readonly Pick<Service, 'kind'>[],
): Exclude<TypeTab, 'all'> | 'all' {
  const kinds = new Set(services.map((s) => s.kind));
  const [only] = kinds;
  if (kinds.size === 1 && only) return TAB_OF[only];
  const kind = (Object.keys(TAB_OF) as ServiceKind[]).find((k) => TAB_OF[k] === asked);
  return kind && kinds.has(kind) ? TAB_OF[kind] : 'all';
}

const TAB_OF: Record<ServiceKind, Exclude<TypeTab, 'all'>> = {
  TOUR: 'tours',
  TRANSFER: 'transfers',
  RENTAL: 'rentals',
  ACCOMMODATION: 'accommodation',
};

/** A tab's address: the search and status stay, the other tab's filters go. */
export function tabHref(base: string, filters: ServiceListFilters, type: TypeTab): string {
  return serviceListHref(base, {
    ...NO_SERVICE_FILTERS,
    q: filters.q,
    status: filters.status,
    type,
  });
}

/** Who can book a tour (ADR-0014 decision 2), as the "Who can book" filter names it. */
export function whoCanBook(
  service: Pick<Service, 'joinerEnabled' | 'privatePrice' | 'privateTiers'>,
): WhoFilter {
  if (!service.joinerEnabled) return 'private';
  return hasPrivateOption(service) ? 'both' : 'joiners';
}

const STATUS_ORDER: Record<ServiceStatus, number> = { PUBLISHED: 0, DRAFT: 1, ARCHIVED: 2 };
const STATUS_FILTER: Record<ServiceStatus, StatusFilter> = {
  PUBLISHED: 'published',
  DRAFT: 'draft',
  ARCHIVED: 'archived',
};

/**
 * The services the filters keep, published first, then drafts, then archived; otherwise in the
 * order given. The search matches the name, ignoring case.
 */
export function filterServices<
  T extends Pick<
    Service,
    | 'name'
    | 'kind'
    | 'tourType'
    | 'joinerEnabled'
    | 'privatePrice'
    | 'privateTiers'
    | 'confirmationMode'
    | 'status'
  > & { rental?: Service['rental'] },
>(services: readonly T[], filters: ServiceListFilters): T[] {
  const q = filters.q.toLocaleLowerCase();
  return services
    .filter(
      (s) =>
        (q === '' || s.name.toLocaleLowerCase().includes(q)) &&
        (filters.type === 'all' || TAB_OF[s.kind] === filters.type) &&
        (filters.type !== 'tours' ||
          filters.tour === 'all' ||
          (s.tourType === 'PACKAGE' ? 'package' : 'day') === filters.tour) &&
        (!departureTab(filters.type) || filters.who === 'all' || whoCanBook(s) === filters.who) &&
        (!departureTab(filters.type) ||
          filters.booking === 'all' ||
          s.confirmationMode === (filters.booking === 'instant' ? 'INSTANT' : 'ON_REQUEST')) &&
        (filters.type !== 'rentals' || filters.by === 'all' || rentedBy(s, filters.by)) &&
        (filters.status === 'all' || STATUS_FILTER[s.status] === filters.status),
    )
    .map((s, i) => ({ s, i }))
    .sort((a, b) => STATUS_ORDER[a.s.status] - STATUS_ORDER[b.s.status] || a.i - b.i)
    .map(({ s }) => s);
}

/** Whether a rental can be rented by the hour, or by the day. */
function rentedBy(service: { rental?: Service['rental'] }, by: 'hour' | 'day'): boolean {
  const rental = service.rental;
  if (!rental) return false;
  return (by === 'hour' ? rental.hourlyPrice : rental.dailyPrice) !== null;
}

/** The Schedule column's first line; a transfer runs on the trips staff schedule (ADR-0020). */
export function periodsLabel(service: Pick<Service, 'departurePeriods' | 'kind'>): string {
  if (service.kind === 'TRANSFER') return 'Scheduled trips';
  return service.departurePeriods.length === 0
    ? 'Scheduled by start time'
    : service.departurePeriods.map((p) => `${p.name} ${p.startTime}`).join(', ');
}

/** The days a tour runs, starting with a capital: "Every day", "Mon to Sat". */
export function runsOnColumn(weekdays: readonly number[]): string {
  const label = runsOnLabel(weekdays);
  return label.charAt(0).toUpperCase() + label.slice(1);
}

/**
 * The Price column: the adult price for joiners ("per seat" on a transfer), else the private
 * trip's ("whole vehicle" on a transfer, ADR-0020).
 */
export function priceColumn(
  service: Pick<
    Service,
    'kind' | 'joinerEnabled' | 'adultPrice' | 'privatePrice' | 'privateTiers'
  > & {
    rental?: Service['rental'];
    accommodation?: Service['accommodation'];
  },
  currency: string,
): { amount: string; unit: string } | null {
  if (service.accommodation) {
    return {
      amount: formatMoney(service.accommodation.nightlyPrice, currency),
      unit: 'per night',
    };
  }
  // A rental's from-price: per hour when it is rented by the hour (Services by type board).
  if (service.rental) {
    const { hourlyPrice, dailyPrice } = service.rental;
    if (hourlyPrice !== null)
      return { amount: formatMoney(hourlyPrice, currency), unit: 'per hour' };
    return dailyPrice === null
      ? null
      : { amount: formatMoney(dailyPrice, currency), unit: 'per day' };
  }
  const transfer = service.kind === 'TRANSFER';
  if (service.joinerEnabled && service.adultPrice !== null) {
    return {
      amount: formatMoney(service.adultPrice, currency),
      unit: transfer ? 'per seat' : 'per adult',
    };
  }
  const amount = privatePriceLabel(service, currency);
  return amount === null ? null : { amount, unit: transfer ? 'whole vehicle' : 'per private trip' };
}

/** A transfer's trips, as its list says them: "Trips through 31 Jan 2027" (ADR-0020). */
export function tripsThroughLabel(lastTripDate: string | undefined): string {
  if (lastTripDate === undefined) return 'No trips scheduled';
  const [y, m, d] = lastTripDate.split('-').map(Number) as [number, number, number];
  const date = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(new Date(Date.UTC(y, m - 1, d)));
  return `Trips through ${date}`;
}

/** "By the hour", "By the day" or "Hour or day": how a rental is rented (ServicesRentals board). */
export function rentedByLabel(rental: Pick<RentalSettings, 'hourlyPrice' | 'dailyPrice'>): string {
  if (rental.hourlyPrice !== null && rental.dailyPrice !== null) return 'Hour or day';
  return rental.hourlyPrice !== null ? 'By the hour' : 'By the day';
}

/** A rental's prices, "₱200.00 / h · ₱900.00 / day" (ServicesRentals board). */
export function rentalPriceLabel(
  rental: Pick<RentalSettings, 'hourlyPrice' | 'dailyPrice'>,
  currency: string,
): string {
  return [
    rental.hourlyPrice !== null && `${formatMoney(rental.hourlyPrice, currency)} / h`,
    rental.dailyPrice !== null && `${formatMoney(rental.dailyPrice, currency)} / day`,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** Minutes after midnight as "07:00"; closing at midnight is "24:00". */
export function minuteLabel(minute: number): string {
  return `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
}

/** Opening hours, "07:00 – 19:00". */
export function openingHoursLabel(
  rental: Pick<RentalSettings, 'opensAtMinute' | 'closesAtMinute'>,
): string {
  return `${minuteLabel(rental.opensAtMinute)} – ${minuteLabel(rental.closesAtMinute)}`;
}

/** "2 rooms", "1 cottage", "1 house": how many a listing has, by its type of place. */
export function roomsLabel(a: Pick<AccommodationSettings, 'roomCount' | 'details'>): string {
  const noun = { HOUSE: 'house', COTTAGE: 'cottage', ROOM: 'room' }[a.details.placeType];
  return `${a.roomCount} ${noun}${a.roomCount === 1 ? '' : 's'}`;
}

/** "up to 3 guests", in each room. */
export function guestsLabel(a: Pick<AccommodationSettings, 'guestsPerRoom'>): string {
  return `up to ${a.guestsPerRoom} ${a.guestsPerRoom === 1 ? 'guest' : 'guests'}`;
}

/** "Check-in 14:00, out 11:00" (Services by type board). */
export function checkInOutLabel(
  a: Pick<AccommodationSettings, 'checkInMinute' | 'checkOutMinute'>,
): string {
  return `Check-in ${minuteLabel(a.checkInMinute)}, out ${minuteLabel(a.checkOutMinute)}`;
}
