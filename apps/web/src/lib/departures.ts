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
