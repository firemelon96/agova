import { departuresResponseSchema, type Departure } from '@agova/validation';
import { getJson } from './organizations';

export type DeparturesResult =
  | { state: 'ok'; departures: Departure[]; truncated: boolean }
  | { state: 'not-found' }
  | { state: 'signed-out' }
  | { state: 'unavailable' };

export interface DeparturesQuery {
  from: string;
  to: string;
  serviceId?: string;
}

/** Departures on local dates `from` to `to` (ADR-0004). Every member may read them. */
export async function getDepartures(
  apiBaseUrl: string,
  cookieHeader: string | null,
  organizationId: string,
  query: DeparturesQuery,
  fetchImpl: typeof fetch = fetch,
): Promise<DeparturesResult> {
  if (!cookieHeader) return { state: 'signed-out' };
  const params = new URLSearchParams({ from: query.from, to: query.to });
  if (query.serviceId) params.set('serviceId', query.serviceId);
  const result = await getJson(
    `${apiBaseUrl}/api/v1/organizations/${encodeURIComponent(organizationId)}/departures?${params}`,
    cookieHeader,
    fetchImpl,
  );
  if (!result) return { state: 'unavailable' };
  if (result.status === 401) return { state: 'signed-out' };
  if (result.status === 404) return { state: 'not-found' };
  const parsed = departuresResponseSchema.safeParse(result.body);
  return parsed.success ? { state: 'ok', ...parsed.data } : { state: 'unavailable' };
}

/**
 * Whether a departure has its row: open dates of a tour have none until first booked (ADR-0015,
 * `id` null). Booking screens use only departures that exist until booking by date arrives.
 */
export function isCreated<T extends { id: string | null }>(d: T): d is T & { id: string } {
  return d.id !== null;
}

/** Today's date (YYYY-MM-DD) in `timeZone`. */
export function todayIn(timeZone: string, now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** A calendar date `days` later (or earlier, when negative). */
export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
}

/** "Morning · 08:00" for a departure of a tour's period (ADR-0014), else "08:00". */
export function departureTimeLabel(d: { localTime: string; periodName: string | null }): string {
  return d.periodName === null ? d.localTime : `${d.periodName} · ${d.localTime}`;
}

/** "Mon, 1 Mar 2027" for a calendar date. */
export function formatLocalDate(date: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'UTC',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(new Date(`${date}T00:00:00Z`));
}

/** Departures grouped by local date, in order. */
export function groupByDate(departures: Departure[]): { date: string; departures: Departure[] }[] {
  const groups: { date: string; departures: Departure[] }[] = [];
  for (const departure of departures) {
    const last = groups.at(-1);
    if (last?.date === departure.localDate) last.departures.push(departure);
    else groups.push({ date: departure.localDate, departures: [departure] });
  }
  return groups;
}

const day = (date: string, parts: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...parts }).format(
    new Date(`${date}T00:00:00Z`),
  );

/** "12 – 25 Dec 2026", "28 Nov – 4 Dec 2026" or "28 Dec 2026 – 3 Jan 2027" for a date range. */
export function formatDateRange(from: string, to: string): string {
  const full = { day: 'numeric', month: 'short', year: 'numeric' } as const;
  if (from === to) return day(from, full);
  if (from.slice(0, 4) !== to.slice(0, 4)) return `${day(from, full)} – ${day(to, full)}`;
  if (from.slice(0, 7) !== to.slice(0, 7)) {
    return `${day(from, { day: 'numeric', month: 'short' })} – ${day(to, full)}`;
  }
  return `${day(from, { day: 'numeric' })} – ${day(to, full)}`;
}

export interface DepartureState {
  label: string;
  variant: 'success' | 'warning' | 'danger' | 'info' | 'outline' | 'secondary';
  /** Why, for a tooltip. */
  title?: string;
}

/**
 * A departure's state for the list, most important first: cancelled, private, held by a private
 * package, date closed (ADR-0015), full, not booked yet, or open.
 */
export function departureState(d: Departure): DepartureState {
  if (d.status === 'CANCELLED') return { label: 'Cancelled', variant: 'danger' };
  if (d.isPrivate) {
    // A transfer's private trip is the whole vehicle (ADR-0020).
    return d.serviceKind === 'TRANSFER'
      ? { label: 'Whole vehicle', variant: 'info', title: 'Booked as the whole vehicle' }
      : { label: 'Private', variant: 'info', title: 'Booked as a private trip' };
  }
  if (d.closedByPackage) {
    return {
      label: 'Closed: private package',
      variant: 'info',
      title: 'A private package of this tour holds these days',
    };
  }
  if (d.dateClosed) {
    return {
      label: 'Date closed',
      variant: 'warning',
      title: 'The date is closed, or the tour does not run that day: no new bookings',
    };
  }
  if (d.seatsLeft === 0) return { label: 'Full', variant: 'warning' };
  // Open for booking either way (Departures board): with bookings, or not yet.
  if (d.seatsTaken === 0) {
    return {
      label: 'No bookings yet',
      variant: 'outline',
      title:
        d.id === null
          ? 'Open for booking. The departure is created by its first booking'
          : 'Open for booking',
    };
  }
  return { label: 'Booked', variant: 'success', title: 'Open for booking' };
}

/**
 * "12:30": the local time a trip leaving at `localTime` arrives, `minutes` later, on the clock of
 * the day it leaves (ADR-0020: a transfer's guest page shows about when it arrives). Past midnight
 * it wraps to the next day's time.
 */
export function arrivalTime(localTime: string, minutes: number): string {
  const [h, m] = localTime.split(':').map(Number) as [number, number];
  const total = (((h * 60 + m + minutes) % 1440) + 1440) % 1440;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(Math.floor(total / 60))}:${pad(total % 60)}`;
}
