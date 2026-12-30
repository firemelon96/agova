import { cache } from 'react';
import {
  bookingResponseSchema,
  bookingsResponseSchema,
  rentalDaysResponseSchema,
  stayNightsResponseSchema,
  type RentalDays,
  type StayNights,
  type Booking,
  type BookingDetail,
  type BookingPaymentSummary,
  type BookingSource,
  type BookingStatus,
  type Departure,
  recordablePaymentMethodSchema,
  type PaymentMethod,
  type ServiceKind,
  type StaffBookingSource,
} from '@agova/validation';
import { getJson } from './organizations';

/**
 * A tour or transfer booking, on a departure. The booking views take only these: rental bookings
 * get their own views with ADR-0021 tasks 7 and 8, and the lists leave them out until then.
 */
export type DepartureBooking = Booking & { departure: NonNullable<Booking['departure']> };
export type DepartureBookingDetail = BookingDetail & {
  departure: NonNullable<BookingDetail['departure']>;
};

/** Whether a booking is on a departure (not a rental booking). */
export function onDeparture<T extends { departure: unknown }>(
  booking: T,
): booking is T & { departure: NonNullable<T['departure']> } {
  return booking.departure !== null && booking.departure !== undefined;
}

/** A booking the tour and transfer views were given back by the API: it is on a departure. */
export function departureBooking<T extends { departure: unknown }>(
  booking: T,
): T & { departure: NonNullable<T['departure']> } {
  if (!onDeparture(booking)) throw new Error('A rental booking in a tour or transfer view');
  return booking;
}

export type BookingsResult<T = DepartureBooking> =
  | { state: 'ok'; bookings: T[]; truncated: boolean; total?: number }
  | { state: 'not-found' }
  | { state: 'signed-out' }
  | { state: 'unavailable' };

export type BookingResult =
  | { state: 'ok'; booking: BookingDetail }
  | { state: 'not-found' }
  | { state: 'signed-out' }
  | { state: 'unavailable' };

export interface BookingsFilter {
  from: string;
  to: string;
  serviceId?: string;
  /** Only tours or only transfers (bookings by type). */
  kind?: ServiceKind;
  /** Any of these statuses; every status when left out. */
  status?: readonly BookingStatus[];
  /** A guest's name, phone or email, or a reference. */
  q?: string;
}

function bookingsParams(query: BookingsFilter): URLSearchParams {
  const params = new URLSearchParams({ from: query.from, to: query.to });
  if (query.serviceId) params.set('serviceId', query.serviceId);
  if (query.kind) params.set('kind', query.kind);
  if (query.status?.length) params.set('status', query.status.join(','));
  if (query.q) params.set('q', query.q);
  return params;
}

/** The bookings list as CSV, with the list's filters (owners and admins: `bookings:export`). */
export function bookingsExportPath(
  organizationId: string,
  query: BookingsFilter,
): `/api/v1/${string}` {
  return `/api/v1/organizations/${encodeURIComponent(organizationId)}/bookings/export?${bookingsParams(query)}`;
}

/** One departure's guest list as CSV (owners and admins: `bookings:export`). */
export function guestListPath(organizationId: string, departureId: string): `/api/v1/${string}` {
  return `/api/v1/organizations/${encodeURIComponent(organizationId)}/departures/${encodeURIComponent(departureId)}/guests`;
}

/**
 * Bookings on the local dates `from` to `to` (ADR-0004): tours and transfers by their departure,
 * rentals out at some point then (ADR-0021 task 8).
 */
export async function getBookings(
  apiBaseUrl: string,
  cookieHeader: string | null,
  organizationId: string,
  query: BookingsFilter & {
    /** One page of the list, with `total`; the first BOOKINGS_LIST_MAX when left out. */
    page?: number;
    pageSize?: number;
  },
  fetchImpl: typeof fetch = fetch,
): Promise<BookingsResult<Booking>> {
  if (!cookieHeader) return { state: 'signed-out' };
  const params = bookingsParams(query);
  if (query.page !== undefined) params.set('page', String(query.page));
  if (query.pageSize !== undefined) params.set('pageSize', String(query.pageSize));
  const result = await getJson(
    `${apiBaseUrl}/api/v1/organizations/${encodeURIComponent(organizationId)}/bookings?${params}`,
    cookieHeader,
    fetchImpl,
  );
  if (!result) return { state: 'unavailable' };
  if (result.status === 401) return { state: 'signed-out' };
  if (result.status === 404) return { state: 'not-found' };
  const parsed = bookingsResponseSchema.safeParse(result.body);
  return parsed.success ? { state: 'ok', ...parsed.data } : { state: 'unavailable' };
}

export type RentalDaysResult =
  { state: 'ok'; rentals: RentalDays[] } | { state: 'signed-out' } | { state: 'unavailable' };

/** Each rental's items day by day, for Week and Month (ADR-0021 task 8). */
export async function getRentalDays(
  apiBaseUrl: string,
  cookieHeader: string | null,
  organizationId: string,
  query: { from: string; to: string; serviceId?: string },
  fetchImpl: typeof fetch = fetch,
): Promise<RentalDaysResult> {
  if (!cookieHeader) return { state: 'signed-out' };
  const params = new URLSearchParams({ from: query.from, to: query.to });
  if (query.serviceId) params.set('serviceId', query.serviceId);
  const result = await getJson(
    `${apiBaseUrl}/api/v1/organizations/${encodeURIComponent(organizationId)}/bookings/rental-days?${params}`,
    cookieHeader,
    fetchImpl,
  );
  if (!result) return { state: 'unavailable' };
  if (result.status === 401) return { state: 'signed-out' };
  const parsed = rentalDaysResponseSchema.safeParse(result.body);
  return parsed.success ? { state: 'ok', rentals: parsed.data.rentals } : { state: 'unavailable' };
}

export type StayNightsResult =
  { state: 'ok'; rooms: StayNights[] } | { state: 'signed-out' } | { state: 'unavailable' };

/** Each accommodation's nights, for Week and Month (ADR-0022). */
export async function getStayNights(
  apiBaseUrl: string,
  cookieHeader: string | null,
  organizationId: string,
  query: { from: string; to: string; serviceId?: string },
  fetchImpl: typeof fetch = fetch,
): Promise<StayNightsResult> {
  if (!cookieHeader) return { state: 'signed-out' };
  const params = new URLSearchParams({ from: query.from, to: query.to });
  if (query.serviceId) params.set('serviceId', query.serviceId);
  const result = await getJson(
    `${apiBaseUrl}/api/v1/organizations/${encodeURIComponent(organizationId)}/bookings/stay-nights?${params}`,
    cookieHeader,
    fetchImpl,
  );
  if (!result) return { state: 'unavailable' };
  if (result.status === 401) return { state: 'signed-out' };
  const parsed = stayNightsResponseSchema.safeParse(result.body);
  return parsed.success
    ? { state: 'ok', rooms: parsed.data.accommodation }
    : { state: 'unavailable' };
}

/** Guests' requests waiting for an answer (ADR-0004 decision 3), soonest to expire first. */
// Cached per request: the frame's sidebar badge and top bar bell both use it.
export const getRequests = cache(async function getRequests(
  apiBaseUrl: string,
  cookieHeader: string | null,
  organizationId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<BookingsResult> {
  if (!cookieHeader) return { state: 'signed-out' };
  const result = await getJson(
    `${apiBaseUrl}/api/v1/organizations/${encodeURIComponent(organizationId)}/bookings/requests`,
    cookieHeader,
    fetchImpl,
  );
  if (!result) return { state: 'unavailable' };
  if (result.status === 401) return { state: 'signed-out' };
  if (result.status === 404) return { state: 'not-found' };
  const parsed = bookingsResponseSchema.safeParse(result.body);
  return parsed.success
    ? { state: 'ok', ...parsed.data, bookings: parsed.data.bookings.filter(onDeparture) }
    : { state: 'unavailable' };
});

/** One booking with its payments and history. */
export async function getBooking(
  apiBaseUrl: string,
  cookieHeader: string | null,
  organizationId: string,
  bookingId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<BookingResult> {
  if (!cookieHeader) return { state: 'signed-out' };
  const result = await getJson(
    `${apiBaseUrl}/api/v1/organizations/${encodeURIComponent(organizationId)}/bookings/${encodeURIComponent(bookingId)}`,
    cookieHeader,
    fetchImpl,
  );
  if (!result) return { state: 'unavailable' };
  if (result.status === 401) return { state: 'signed-out' };
  if (result.status === 404) return { state: 'not-found' };
  const parsed = bookingResponseSchema.safeParse(result.body);
  return parsed.success ? { state: 'ok', booking: parsed.data.booking } : { state: 'unavailable' };
}

const SOURCE_LABELS: Record<BookingSource, string> = {
  WALK_IN: 'Walk-in',
  MESSENGER: 'Messenger',
  PHONE: 'Phone',
  HOTEL: 'Hotel',
  AGENT: 'Agent',
  OTHER: 'Other',
  ONLINE: 'Online',
};
/** What staff can pick in the booking form: every source except the public page's. */
export const BOOKING_SOURCES = Object.keys(SOURCE_LABELS).filter(
  (s) => s !== 'ONLINE',
) as StaffBookingSource[];
export function sourceLabel(source: BookingSource): string {
  return SOURCE_LABELS[source];
}

const STATUS_LABELS: Record<BookingStatus, string> = {
  PENDING: 'Pending',
  CONFIRMED: 'Confirmed',
  CANCELLED: 'Cancelled',
  COMPLETED: 'Completed',
  NO_SHOW: 'No-show',
  EXPIRED: 'Expired',
};
export function bookingStatusLabel(status: BookingStatus): string {
  return STATUS_LABELS[status];
}

const METHOD_LABELS: Record<PaymentMethod, string> = {
  CASH: 'Cash',
  GCASH: 'GCash',
  MAYA: 'Maya',
  BANK_TRANSFER: 'Bank transfer',
  CARD: 'Card',
  QRPH: 'QR Ph',
  OTHER: 'Other',
};
/** The methods staff can record; card and QR Ph payments come only through the gateway (ADR-0005). */
export const PAYMENT_METHODS = recordablePaymentMethodSchema.options;
/** A payment's method; null is an online payment not made yet (ADR-0005). */
export function paymentMethodLabel(method: PaymentMethod | null): string {
  return method === null ? 'Online, not paid yet' : METHOD_LABELS[method];
}

/**
 * How a booking stands with money, in words, with a badge tone. A booking that owes nothing
 * because it was cancelled says so ("Nothing owed", or "Refunded" once its money went back),
 * rather than "Paid".
 */
export function paymentLabel(summary: BookingPaymentSummary): {
  label: string;
  tone: 'success' | 'warning' | 'danger' | 'info';
} {
  switch (summary.status) {
    case 'UNPAID':
      return { label: 'Unpaid', tone: 'danger' };
    case 'PARTIAL':
      return { label: 'Partly paid', tone: 'warning' };
    case 'OVERPAID':
      return { label: summary.amountDue === 0 ? 'Refund due' : 'Overpaid', tone: 'info' };
    case 'PAID':
      if (summary.amountDue === 0 && summary.paidAmount === 0) {
        return { label: 'Nothing owed', tone: 'info' };
      }
      if (summary.amountDue === 0) return { label: 'Refunded', tone: 'info' };
      return { label: 'Paid', tone: 'success' };
  }
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** "2 adults, 1 child, 1 infant". */
export function partyLabel(party: { adults: number; children: number; infants: number }): string {
  return [
    plural(party.adults, 'adult', 'adults'),
    ...(party.children > 0 ? [plural(party.children, 'child', 'children')] : []),
    ...(party.infants > 0 ? [plural(party.infants, 'infant', 'infants')] : []),
  ].join(', ');
}

/** A received time in the organization's timezone: "6 Dec 2026, 09:30". */
export function formatInstant(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone,
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(iso));
}

/**
 * Whether staff can add a booking to a departure: scheduled, not started, not private, not closed
 * by a private package of its tour (ADR-0014 decision 5), on a date open for the tour (ADR-0015),
 * and with a seat left. The API decides.
 */
export function departureOpenForBooking(
  d: Pick<
    Departure,
    'status' | 'startsAt' | 'isPrivate' | 'closedByPackage' | 'dateClosed' | 'seatsLeft'
  >,
  now: string,
): boolean {
  return (
    d.status === 'SCHEDULED' &&
    !d.dateClosed &&
    d.startsAt > now &&
    !d.isPrivate &&
    !d.closedByPackage &&
    d.seatsLeft > 0
  );
}

/** Whether a pending booking is a guest's request still waiting for the business's answer. */
export function awaitingAnswer(b: Pick<Booking, 'status' | 'request'>): boolean {
  return b.status === 'PENDING' && b.request !== null && b.request.approvedAt === null;
}

/**
 * The booking's status in a line, for the calendar's preview (wireframes canvas): "Pending ·
 * waiting for your answer" for a request, "Pending · deposit due by 12 Dec 2026, 18:00" while a
 * deposit is awaited, otherwise the status.
 */
export function bookingStatusLine(
  b: Pick<Booking, 'status' | 'request' | 'holdExpiresAt'>,
  timeZone: string,
): string {
  if (awaitingAnswer(b)) return 'Pending · waiting for your answer';
  if (b.status === 'PENDING' && b.holdExpiresAt !== null) {
    return `Pending · deposit due by ${formatInstant(b.holdExpiresAt, timeZone)}`;
  }
  return bookingStatusLabel(b.status);
}

/**
 * How a private booking is named beside the party: a transfer's is the whole vehicle (ADR-0020),
 * told by its route, which only a transfer has.
 */
export function privateWord(b: { departure: { routeFrom: string | null } }): string {
  return b.departure.routeFrom !== null ? 'whole vehicle' : 'private';
}

/** The departure's seats as the preview gives them: "18 of 20 seats taken, this booking included". */
export function departureSeatsLine(
  seats: { capacity: number; seatsTaken: number },
  b: Pick<Booking, 'status' | 'isPrivate'> & { departure: { routeFrom: string | null } },
): string {
  if (b.isPrivate) {
    const word = privateWord(b);
    return `${word[0]?.toUpperCase()}${word.slice(1)}: the group has all ${seats.capacity} seats`;
  }
  const taken = `${seats.seatsTaken} of ${seats.capacity} seats taken`;
  const holds = b.status !== 'CANCELLED' && b.status !== 'EXPIRED';
  return holds ? `${taken}, this booking included` : taken;
}
