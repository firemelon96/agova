import { hasPrivateOption, type Service, type ServiceStatus } from '@agova/validation';
import { formatMoney, privatePriceLabel, runsOnLabel } from './services';

// The Services page's table (wireframes canvas, "Services" board; owner request 2026-12-15):
// search, four filters and pages over the business's services. A business has at most
// SERVICES_PER_ORGANIZATION_MAX of them, so the page loads them all and filters here.

/** Services on one page of the table. */
export const SERVICES_PAGE_SIZE = 10;

export type TourTypeFilter = 'all' | 'day' | 'package' | 'transfer';
export type WhoFilter = 'all' | 'joiners' | 'private' | 'both';
export type BookingFilter = 'all' | 'instant' | 'request';
export type StatusFilter = 'all' | 'published' | 'draft' | 'archived';

export interface ServiceListFilters {
  q: string;
  type: TourTypeFilter;
  who: WhoFilter;
  booking: BookingFilter;
  status: StatusFilter;
}

export const NO_SERVICE_FILTERS: ServiceListFilters = {
  q: '',
  type: 'all',
  who: 'all',
  booking: 'all',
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
  return {
    filters: {
      q,
      type: pick(first(params.type), ['day', 'package', 'transfer'], 'all'),
      who: pick(first(params.who), ['joiners', 'private', 'both'], 'all'),
      booking: pick(first(params.booking), ['instant', 'request'], 'all'),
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
  if (filters.who !== 'all') query.set('who', filters.who);
  if (filters.booking !== 'all') query.set('booking', filters.booking);
  if (filters.status !== 'all') query.set('status', filters.status);
  if (page > 1) query.set('page', String(page));
  const search = query.toString();
  return search ? `${base}?${search}` : base;
}

/** Whether any filter or the search is set. */
export function isFiltered(filters: ServiceListFilters): boolean {
  return (
    filters.q !== '' ||
    filters.type !== 'all' ||
    filters.who !== 'all' ||
    filters.booking !== 'all' ||
    filters.status !== 'all'
  );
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
  >,
>(services: readonly T[], filters: ServiceListFilters): T[] {
  const q = filters.q.toLocaleLowerCase();
  return services
    .filter(
      (s) =>
        (q === '' || s.name.toLocaleLowerCase().includes(q)) &&
        (filters.type === 'all' || serviceType(s) === filters.type) &&
        (filters.who === 'all' || whoCanBook(s) === filters.who) &&
        (filters.booking === 'all' ||
          s.confirmationMode === (filters.booking === 'instant' ? 'INSTANT' : 'ON_REQUEST')) &&
        (filters.status === 'all' || STATUS_FILTER[s.status] === filters.status),
    )
    .map((s, i) => ({ s, i }))
    .sort((a, b) => STATUS_ORDER[a.s.status] - STATUS_ORDER[b.s.status] || a.i - b.i)
    .map(({ s }) => s);
}

/** A tour's start times, as the Departures column says them. */
/** What a service is, as the type filter names it: a day tour, a package or a transfer. */
function serviceType(s: Pick<Service, 'kind' | 'tourType'>): Exclude<TourTypeFilter, 'all'> {
  if (s.kind === 'TRANSFER') return 'transfer';
  return s.tourType === 'PACKAGE' ? 'package' : 'day';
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

/** The Price column: the adult price for joiners, else the private trip's. */
export function priceColumn(
  service: Pick<Service, 'joinerEnabled' | 'adultPrice' | 'privatePrice' | 'privateTiers'>,
  currency: string,
): { amount: string; unit: string } | null {
  if (service.joinerEnabled && service.adultPrice !== null) {
    return { amount: formatMoney(service.adultPrice, currency), unit: 'per adult' };
  }
  const amount = privatePriceLabel(service, currency);
  return amount === null ? null : { amount, unit: 'per private trip' };
}
