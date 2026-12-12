import {
  bookingStatusSchema,
  type Booking,
  type BookingStatus,
  type ClosedDate,
} from '@agova/validation';
import { addDays } from './departures';

// The bookings month calendar (owner decisions, 2026-12-07): each booking is an event on its
// departure's local day; weeks start on Sunday (kept, owner decision 2026-12-12); a status filter shows
// active bookings (pending, confirmed) unless asked for more. Pure functions.

/** Days in the grid: six weeks always, so the page does not change height between months. */
export const CALENDAR_DAYS = 42;

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;

/** A `YYYY-MM` value, or null when it is not one. */
export function parseMonth(value: string | undefined): string | null {
  return value !== undefined && MONTH.test(value) ? value : null;
}

/** The month (`YYYY-MM`) a date falls in. */
export function monthOf(date: string): string {
  return date.slice(0, 7);
}

/** The month `n` months after `month` (before, when negative). */
export function addMonths(month: string, n: number): string {
  const [year, m] = month.split('-').map(Number) as [number, number];
  const index = year * 12 + (m - 1) + n;
  return `${String(Math.floor(index / 12)).padStart(4, '0')}-${String((index % 12) + 1).padStart(2, '0')}`;
}

/** "December 2026". */
export function formatMonth(month: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'UTC',
    month: 'long',
    year: 'numeric',
  }).format(new Date(`${month}-01T00:00:00Z`));
}

/** The 42 dates shown for `month`: from the Sunday on or before the 1st. */
export function monthGrid(month: string): string[] {
  const first = `${month}-01`;
  const weekday = new Date(`${first}T00:00:00Z`).getUTCDay();
  const start = addDays(first, -weekday);
  return Array.from({ length: CALENDAR_DAYS }, (_, i) => addDays(start, i));
}

const HIDDEN_BY_DEFAULT: ReadonlySet<BookingStatus> = new Set(['CANCELLED', 'EXPIRED']);

/** Whether the booking still holds its seats (not cancelled or expired). */
export function holdsSeats(status: BookingStatus): boolean {
  return !HIDDEN_BY_DEFAULT.has(status);
}

/**
 * Which bookings the calendar shows (owner decision, 2026-12-12): `active` (pending and
 * confirmed, the default), `all`, or one status.
 */
export type StatusFilter = 'active' | 'all' | BookingStatus;

/**
 * The status filter from the address: `?status=all|PENDING|...`. The older `?cancelled=1` means
 * every status; anything else is the default, active bookings.
 */
export function statusFilterFrom(
  status: string | undefined,
  cancelled: string | undefined,
): StatusFilter {
  if (status === 'all') return 'all';
  const one = bookingStatusSchema.safeParse(status);
  if (one.success) return one.data;
  return cancelled === '1' ? 'all' : 'active';
}

/** Whether a booking with `status` passes the filter. */
export function matchesStatus(status: BookingStatus, filter: StatusFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'active') return status === 'PENDING' || status === 'CONFIRMED';
  return status === filter;
}

/** Whether the filter can show cancelled or expired bookings. */
export function showsCancelled(filter: StatusFilter): boolean {
  return filter === 'all' || filter === 'CANCELLED' || filter === 'EXPIRED';
}

/** Bookings by local date that pass the filter, each day in departure-time order. */
export function bookingsByDay(
  bookings: readonly Booking[],
  filter: StatusFilter,
): Map<string, Booking[]> {
  const days = new Map<string, Booking[]>();
  for (const b of bookings) {
    if (!matchesStatus(b.status, filter)) continue;
    const list = days.get(b.departure.localDate);
    if (list) list.push(b);
    else days.set(b.departure.localDate, [b]);
  }
  for (const list of days.values()) {
    list.sort(
      (a, b) =>
        a.departure.localTime.localeCompare(b.departure.localTime) ||
        a.createdAt.localeCompare(b.createdAt),
    );
  }
  return days;
}

export type EventTone = 'confirmed' | 'pending' | 'done' | 'cancelled';

/** The event's colour group: completed and no-show share one (owner decision, 2026-12-12). */
export function eventTone(status: BookingStatus): EventTone {
  switch (status) {
    case 'CONFIRMED':
      return 'confirmed';
    case 'PENDING':
      return 'pending';
    case 'COMPLETED':
    case 'NO_SHOW':
      return 'done';
    case 'CANCELLED':
    case 'EXPIRED':
      return 'cancelled';
  }
}

/** Everyone aboard, or the seats a private booking holds. */
export function eventPeople(b: Pick<Booking, 'adults' | 'children' | 'infants'>): number {
  return b.adults + b.children + b.infants;
}

// The FullCalendar views (owner decision, 2026-12-09): month and week grids drawn by FullCalendar,
// in its UTC mode with each booking at its departure's local date and time, so the browser's own
// timezone never moves an event.

/** The Sunday on or before `date`. */
export function weekStart(date: string): string {
  return addDays(date, -new Date(`${date}T00:00:00Z`).getUTCDay());
}

/** "6 – 12 Dec 2026", or across months and years as needed, for the week starting `start`. */
export function formatWeek(start: string): string {
  const end = addDays(start, 6);
  const fmt = (d: string, opts: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...opts }).format(
      new Date(`${d}T00:00:00Z`),
    );
  const endText = fmt(end, { day: 'numeric', month: 'short', year: 'numeric' });
  if (start.slice(0, 4) !== end.slice(0, 4)) {
    return `${fmt(start, { day: 'numeric', month: 'short', year: 'numeric' })} – ${endText}`;
  }
  if (start.slice(0, 7) !== end.slice(0, 7)) {
    return `${fmt(start, { day: 'numeric', month: 'short' })} – ${endText}`;
  }
  return `${fmt(start, { day: 'numeric' })} – ${endText}`;
}

/** The wall-clock time now in `timeZone`, as `YYYY-MM-DDTHH:mm:ss` without an offset. */
export function localNow(timeZone: string, now: Date = new Date()): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`;
}

export interface CalendarEvent {
  /** The booking's id, or `<id>~<day>` for the later days of a package. */
  id: string;
  title: string;
  /** The local date and time, `YYYY-MM-DDTHH:mm:00`, for FullCalendar's UTC mode. */
  start: string;
  extendedProps: {
    bookingId: string;
    /** Day of the trip, 1 on the departure's day. */
    day: number;
    /** The trip's days: 1 for a day tour. */
    days: number;
  };
}

/**
 * FullCalendar events for the bookings that pass the filter, in departure-time order. A package
 * booking (ADR-0014) also shows on each later day of the trip, before that day's departures,
 * since it is already under way (wireframes canvas, Bookings calendar). `packageDays` gives the
 * days of each package service by id.
 */
export function toCalendarEvents(
  bookings: readonly Booking[],
  filter: StatusFilter,
  packageDays: Readonly<Record<string, number>> = {},
): CalendarEvent[] {
  return [...bookingsByDay(bookings, filter).values()].flat().flatMap((b) => {
    const days = packageDays[b.departure.serviceId] ?? 1;
    const first: CalendarEvent = {
      id: b.id,
      title: b.guest.name,
      start: `${b.departure.localDate}T${b.departure.localTime}:00`,
      extendedProps: { bookingId: b.id, day: 1, days },
    };
    const later = Array.from({ length: days - 1 }, (_, i): CalendarEvent => ({
      id: `${b.id}~${i + 2}`,
      title: b.guest.name,
      start: `${addDays(b.departure.localDate, i + 1)}T00:00:00`,
      extendedProps: { bookingId: b.id, day: i + 2, days },
    }));
    return [first, ...later];
  });
}

/** One service's closed dates in the range shown. */
export interface ServiceClosedDates {
  serviceName: string;
  closedDates: readonly ClosedDate[];
}

/** What a day says when a tour is closed on it (ADR-0015). */
export interface ClosedDayNote {
  /** "Typhoon" for the one service shown; the services' names with all services. */
  text: string;
  /** Shade the whole day: only when one service is shown (owner decision, 2026-12-12). */
  shaded: boolean;
}

/**
 * Closed dates by day. With one service shown the day is shaded and gives the closure's note;
 * with all services it only names the services closed that day, since the others still run.
 */
export function closedDayNotes(
  services: readonly ServiceClosedDates[],
  oneService: boolean,
): Map<string, ClosedDayNote> {
  const byDay = new Map<string, { names: string[]; notes: string[] }>();
  for (const s of services) {
    for (const c of s.closedDates) {
      const day = byDay.get(c.date) ?? { names: [], notes: [] };
      day.names.push(s.serviceName);
      if (c.note) day.notes.push(c.note);
      byDay.set(c.date, day);
    }
  }
  return new Map(
    [...byDay].map(([date, d]) => [
      date,
      oneService
        ? { text: d.notes.join(', '), shaded: true }
        : { text: [...d.names].sort((a, b) => a.localeCompare(b)).join(', '), shaded: false },
    ]),
  );
}
