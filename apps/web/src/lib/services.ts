import {
  closedDatesResponseSchema,
  hasPrivateOption,
  lowestPrivatePrice,
  serviceResponseSchema,
  type ClosedDate,
  servicesResponseSchema,
  rentalOutagesResponseSchema,
  servicePhotosResponseSchema,
  type StoredImage,
  type ConfirmationMode,
  type FeeCollection,
  type PrivateTier,
  type RentalOutage,
  type Service,
  type ServiceStatus,
} from '@agova/validation';
import { getJson } from './organizations';

export type ServicesResult =
  | {
      state: 'ok';
      services: Service[];
      serviceLimit: number;
      /** A transfer's last scheduled trip, by service id (local date). */
      tripsThrough: Record<string, string>;
    }
  | { state: 'not-found' }
  | { state: 'signed-out' }
  | { state: 'unavailable' };

export type ServiceResult =
  | { state: 'ok'; service: Service }
  | { state: 'not-found' }
  | { state: 'signed-out' }
  | { state: 'unavailable' };

function servicesUrl(apiBaseUrl: string, organizationId: string, serviceId?: string): string {
  const base = `${apiBaseUrl}/api/v1/organizations/${encodeURIComponent(organizationId)}/services`;
  return serviceId ? `${base}/${encodeURIComponent(serviceId)}` : base;
}

/** The organization's services (ADR-0004). Every member may read them; the API decides. */
export async function getServices(
  apiBaseUrl: string,
  cookieHeader: string | null,
  organizationId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ServicesResult> {
  if (!cookieHeader) return { state: 'signed-out' };
  const result = await getJson(servicesUrl(apiBaseUrl, organizationId), cookieHeader, fetchImpl);
  if (!result) return { state: 'unavailable' };
  if (result.status === 401) return { state: 'signed-out' };
  if (result.status === 404) return { state: 'not-found' };
  const parsed = servicesResponseSchema.safeParse(result.body);
  return parsed.success
    ? {
        state: 'ok',
        services: parsed.data.services,
        serviceLimit: parsed.data.serviceLimit,
        tripsThrough: parsed.data.tripsThrough,
      }
    : { state: 'unavailable' };
}

/**
 * How many of the business's services count toward its limit: drafts and published ones, not
 * archived ones (owner decision 2026-12-19). The API enforces it; this only shows it.
 */
export function serviceRoom(
  services: readonly Pick<Service, 'status'>[],
  limit: number,
): { used: number; limit: number; full: boolean } {
  const used = services.filter((service) => service.status !== 'ARCHIVED').length;
  return { used, limit, full: used >= limit };
}

/** "3 of 5 services", for the Services page. */
export function serviceRoomLabel({ used, limit }: { used: number; limit: number }): string {
  return `${used} of ${limit} ${limit === 1 ? 'service' : 'services'}`;
}

/** One service. Another organization's service, or none: not-found. */
export async function getService(
  apiBaseUrl: string,
  cookieHeader: string | null,
  organizationId: string,
  serviceId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ServiceResult> {
  if (!cookieHeader) return { state: 'signed-out' };
  const result = await getJson(
    servicesUrl(apiBaseUrl, organizationId, serviceId),
    cookieHeader,
    fetchImpl,
  );
  if (!result) return { state: 'unavailable' };
  if (result.status === 401) return { state: 'signed-out' };
  if (result.status === 404) return { state: 'not-found' };
  const parsed = serviceResponseSchema.safeParse(result.body);
  return parsed.success ? { state: 'ok', service: parsed.data.service } : { state: 'unavailable' };
}

export type ServicePhotosResult =
  | { state: 'ok'; photos: StoredImage[] }
  | { state: 'not-found' }
  | { state: 'signed-out' }
  | { state: 'unavailable' };

/** A trip's photos, in order (ADR-0018). Every member may see them; none when uploads are off. */
export async function getServicePhotos(
  apiBaseUrl: string,
  cookieHeader: string | null,
  organizationId: string,
  serviceId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ServicePhotosResult> {
  if (!cookieHeader) return { state: 'signed-out' };
  const result = await getJson(
    `${servicesUrl(apiBaseUrl, organizationId, serviceId)}/photos`,
    cookieHeader,
    fetchImpl,
  );
  if (!result) return { state: 'unavailable' };
  if (result.status === 401) return { state: 'signed-out' };
  if (result.status === 404) return { state: 'not-found' };
  const parsed = servicePhotosResponseSchema.safeParse(result.body);
  return parsed.success ? { state: 'ok', photos: parsed.data.photos } : { state: 'unavailable' };
}

export type ClosedDatesResult =
  | { state: 'ok'; closedDates: ClosedDate[] }
  | { state: 'not-found' }
  | { state: 'signed-out' }
  | { state: 'unavailable' };

/** A tour's closed dates from `from` to `to` (ADR-0015). Every member may read them. */
export async function getClosedDates(
  apiBaseUrl: string,
  cookieHeader: string | null,
  organizationId: string,
  serviceId: string,
  range: { from: string; to: string },
  fetchImpl: typeof fetch = fetch,
): Promise<ClosedDatesResult> {
  if (!cookieHeader) return { state: 'signed-out' };
  const result = await getJson(
    `${servicesUrl(apiBaseUrl, organizationId, serviceId)}/closed-dates?${new URLSearchParams(range)}`,
    cookieHeader,
    fetchImpl,
  );
  if (!result) return { state: 'unavailable' };
  if (result.status === 401) return { state: 'signed-out' };
  if (result.status === 404) return { state: 'not-found' };
  const parsed = closedDatesResponseSchema.safeParse(result.body);
  return parsed.success
    ? { state: 'ok', closedDates: parsed.data.closedDates }
    : { state: 'unavailable' };
}

export type RentalOutagesResult =
  | { state: 'ok'; outages: RentalOutage[] }
  | { state: 'not-found' }
  | { state: 'signed-out' }
  | { state: 'unavailable' };

/** A rental's items out of use now or planned (ADR-0021 decision 13), soonest first. */
export async function getRentalOutages(
  apiBaseUrl: string,
  cookieHeader: string | null,
  organizationId: string,
  serviceId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<RentalOutagesResult> {
  if (!cookieHeader) return { state: 'signed-out' };
  const result = await getJson(
    `${servicesUrl(apiBaseUrl, organizationId, serviceId)}/outages`,
    cookieHeader,
    fetchImpl,
  );
  if (!result) return { state: 'unavailable' };
  if (result.status === 401) return { state: 'signed-out' };
  if (result.status === 404) return { state: 'not-found' };
  const parsed = rentalOutagesResponseSchema.safeParse(result.body);
  return parsed.success ? { state: 'ok', outages: parsed.data.outages } : { state: 'unavailable' };
}

/**
 * An amount in minor units, for display: 140050 PHP is "₱1,400.50". A currency code this runtime
 * does not know is shown as plain text ("ABC 1,400.50") instead of failing the page.
 */
export function formatMoney(minor: number, currency: string): string {
  try {
    return new Intl.NumberFormat('en-PH', { style: 'currency', currency }).format(minor / 100);
  } catch {
    const amount = new Intl.NumberFormat('en-PH', { minimumFractionDigits: 2 }).format(minor / 100);
    return `${currency} ${amount}`;
  }
}

/** 510 minutes is "8 h 30 min"; 2 880 minutes is "48 h". */
export function formatDuration(minutes: number): string {
  const hours = Math.trunc(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest} min`;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}

/**
 * A tour's length as guests and staff read it: "8 h" for a day tour, "3 days, 2 nights" for a
 * package (ADR-0014).
 */
export function formatTourDuration(service: {
  tourType: 'DAY' | 'PACKAGE';
  durationMinutes: number;
  durationDays: number | null;
  durationNights: number | null;
}): string {
  if (service.tourType !== 'PACKAGE' || service.durationDays === null) {
    return formatDuration(service.durationMinutes);
  }
  const nights = service.durationNights ?? 0;
  return `${service.durationDays} days, ${nights} ${nights === 1 ? 'night' : 'nights'}`;
}

/** Who can book a tour (ADR-0014 decision 2), or how guests travel on a transfer (ADR-0020). */
export function bookingModesLabel(service: {
  kind: Service['kind'];
  joinerEnabled: boolean;
  privatePrice: number | null;
  privateTiers: readonly PrivateTier[];
}): string {
  if (service.kind === 'TRANSFER') {
    if (!service.joinerEnabled) return 'Whole vehicle only';
    return hasPrivateOption(service) ? 'Shared seats and whole vehicle' : 'Shared seats';
  }
  if (!service.joinerEnabled) return 'Private groups only';
  return hasPrivateOption(service) ? 'Joiners and private groups' : 'Joiners';
}

/** The private trip's price: "₱9,000", or "From ₱2,000" with rates by group size. */
export function privatePriceLabel(
  service: { privatePrice: number | null; privateTiers: readonly PrivateTier[] },
  currency: string,
): string | null {
  const lowest = lowestPrivatePrice(service);
  if (lowest === null) return null;
  const amount = formatMoney(lowest, currency);
  return service.privatePrice === null ? `From ${amount}` : amount;
}

/** One rate by group size, as guests and staff read it: "Up to 2 guests". */
export function privateTierLabel(upTo: number): string {
  return upTo === 1 ? 'Up to 1 guest' : `Up to ${upTo} guests`;
}

const WEEKDAY_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/**
 * The days a tour runs (ISO weekdays, 1 Monday … 7 Sunday), as staff read them: "every day",
 * "Mon to Sat" for days in a row, else "Mon, Wed, Fri".
 */
export function runsOnLabel(weekdays: readonly number[]): string {
  const days = [...new Set(weekdays)].filter((d) => d >= 1 && d <= 7).sort((a, b) => a - b);
  if (days.length === 7) return 'every day';
  if (days.length === 0) return 'no days';
  const inARow = days.every((d, i) => i === 0 || d === days[i - 1]! + 1);
  const name = (d: number) => WEEKDAY_SHORT[d - 1]!;
  if (inARow && days.length >= 3) return `${name(days[0]!)} to ${name(days.at(-1)!)}`;
  return days.map(name).join(', ');
}

/** What a tour costs, in a line: per adult for joiners, else the private trip's price. */
export function startingPriceLabel(
  service: {
    joinerEnabled: boolean;
    adultPrice: number | null;
    privatePrice: number | null;
    privateTiers: readonly PrivateTier[];
  },
  currency: string,
): string {
  if (service.joinerEnabled && service.adultPrice !== null) {
    return `${formatMoney(service.adultPrice, currency)} per adult`;
  }
  const privatePrice = privatePriceLabel(service, currency);
  return privatePrice === null ? 'No price yet' : `${privatePrice} per private trip`;
}

/**
 * The price a public trip card leads with (owner decision 2026-12-13): the adult price for trips
 * people can join, else the private trip's price; null when the trip has neither. The full price
 * list, fees and deposit stay on the trip's own page.
 */
export function tripCardPrice(
  service: {
    joinerEnabled: boolean;
    adultPrice: number | null;
    privatePrice: number | null;
    privateTiers: readonly PrivateTier[];
  },
  currency: string,
): { amount: string; unit: string | null } | null {
  const shared = service.joinerEnabled && service.adultPrice !== null;
  const minor = shared ? service.adultPrice : lowestPrivatePrice(service);
  if (minor === null) return null;
  if (minor === 0) return { amount: 'Free', unit: null };
  return {
    amount: `From ${formatMoney(minor, currency)}`,
    unit: shared ? 'per adult' : 'per group',
  };
}

/** "Transfer" for a transfer (ADR-0020), else its tour type. */
export function serviceTypeLabel(service: Pick<Service, 'kind' | 'tourType'>): string {
  return service.kind === 'TRANSFER' ? 'Transfer' : tourTypeLabel(service.tourType);
}

/**
 * The line under a service's name on the public pages: "Day tour · 8 h", or for a transfer its
 * route and about how long it takes, "Transfer · Puerto Princesa to El Nido · about 5 h 30 min"
 * (ADR-0020).
 */
export function publicServiceLine(
  service: Pick<
    Service,
    | 'kind'
    | 'tourType'
    | 'routeFrom'
    | 'routeTo'
    | 'durationMinutes'
    | 'durationDays'
    | 'durationNights'
  >,
): string {
  if (service.kind === 'TRANSFER') {
    const route =
      service.routeFrom && service.routeTo ? ` · ${service.routeFrom} to ${service.routeTo}` : '';
    return `Transfer${route} · about ${formatDuration(service.durationMinutes)}`;
  }
  return `${tourTypeLabel(service.tourType)} · ${formatTourDuration(service)}`;
}

/** "Day tour" or "Package tour". */
export function tourTypeLabel(tourType: 'DAY' | 'PACKAGE'): string {
  return tourType === 'PACKAGE' ? 'Package tour' : 'Day tour';
}

const STATUS_LABELS: Record<ServiceStatus, string> = {
  DRAFT: 'Draft',
  PUBLISHED: 'Published',
  ARCHIVED: 'Archived',
};

export function serviceStatusLabel(status: ServiceStatus): string {
  return STATUS_LABELS[status];
}

const CONFIRMATION_LABELS: Record<ConfirmationMode, string> = {
  INSTANT: 'Instant',
  ON_REQUEST: 'On request',
};

export function confirmationModeLabel(mode: ConfirmationMode): string {
  return CONFIRMATION_LABELS[mode];
}

const FEE_COLLECTION_LABELS: Record<FeeCollection, string> = {
  INCLUDED: 'Included in the price',
  PAY_ON_DAY: 'Paid on the day',
};

export function feeCollectionLabel(collection: FeeCollection): string {
  return FEE_COLLECTION_LABELS[collection];
}
