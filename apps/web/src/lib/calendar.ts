import type { Booking, BookingStatus } from '@agova/validation';
import { addDays } from './departures';

// The bookings month calendar (owner decisions, 2026-12-07): each booking is an event on its
// departure's local day; weeks start on Sunday; cancelled and expired bookings are hidden unless
// asked for. Pure functions, so the page stays a server component.

/** Days in the grid: six weeks always, so the page does not change height between months. */
export const CALENDAR_DAYS = 42;
/** Events shown in one day on wide screens before "+N more". */
export const EVENTS_PER_DAY = 3;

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
 * Bookings by local date, each day in departure-time order. Cancelled and expired bookings are
 * left out unless `showCancelled`.
 */
export function bookingsByDay(
  bookings: readonly Booking[],
  showCancelled: boolean,
): Map<string, Booking[]> {
  const days = new Map<string, Booking[]>();
  for (const b of bookings) {
    if (!showCancelled && !holdsSeats(b.status)) continue;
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

export type EventTone = 'confirmed' | 'pending' | 'done' | 'problem' | 'cancelled';

/** The event's colour group. */
export function eventTone(status: BookingStatus): EventTone {
  switch (status) {
    case 'CONFIRMED':
      return 'confirmed';
    case 'PENDING':
      return 'pending';
    case 'COMPLETED':
      return 'done';
    case 'NO_SHOW':
      return 'problem';
    case 'CANCELLED':
    case 'EXPIRED':
      return 'cancelled';
  }
}

/** Everyone aboard, or the seats a private booking holds. */
export function eventPeople(b: Pick<Booking, 'adults' | 'children' | 'infants'>): number {
  return b.adults + b.children + b.infants;
}
