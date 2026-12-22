import { bookingStatusSchema, type BookingStatus } from '@agova/validation';
import { addDays } from './departures';

// Dates and the status filter for the bookings views. Weeks start on Sunday (owner decision
// 2026-12-12). The status filter shows active bookings (pending, confirmed) unless asked for more;
// only the List has it (owner decision 2026-12-22). Pure functions.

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

/** The statuses to ask the API for; undefined for every status. */
export function statusesOf(filter: StatusFilter): BookingStatus[] | undefined {
  if (filter === 'all') return undefined;
  if (filter === 'active') return ['PENDING', 'CONFIRMED'];
  return [filter];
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

/** The last day of a trip of `days` days that starts on `date`. */
export function tripEnd(date: string, days: number): string {
  return addDays(date, Math.max(1, days) - 1);
}
