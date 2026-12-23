import type { Booking, RentalDay, RentalDays } from '@agova/validation';
import { addDays } from './departures';
import { rentedByLabel } from './service-list';

// Rentals in Bookings Week, Month and the day sheet (ADR-0021 task 8; boards RentalBookingsWeek,
// RentalBookingsMonth, and TypeBookingsWeek and TypeBookingsMonth on the All tab).

export type RentalBooking = Booking & { rental: NonNullable<Booking['rental']> };

/** The rental bookings among these, by pick-up. */
export function rentalBookingsOf(bookings: readonly Booking[]): RentalBooking[] {
  return bookings
    .filter((b): b is RentalBooking => b.rental !== null)
    .sort((a, b) => a.rental.startsAt.localeCompare(b.rental.startsAt));
}

/** The last day the items are out: a return at midnight ends on the day before. */
export function lastDayOut(r: RentalBooking['rental']): string {
  return r.returnTime === '00:00' && r.returnDate > r.localDate
    ? addDays(r.returnDate, -1)
    : r.returnDate;
}

/** Whether the booking's items are out at some point on `date`. */
export function outOn(r: RentalBooking['rental'], date: string): boolean {
  return r.localDate <= date && date <= lastDayOut(r);
}

/**
 * A booking's bar in the week: the days it covers, cut at the week's edges. Null when it is out
 * on none of them.
 */
export function rentalBar(
  r: RentalBooking['rental'],
  days: readonly string[],
): { start: number; span: number; fromBefore: boolean; goesOn: boolean } | null {
  const first = days[0];
  const last = days.at(-1);
  if (!first || !last) return null;
  const end = lastDayOut(r);
  if (end < first || r.localDate > last) return null;
  const from = r.localDate < first ? first : r.localDate;
  const to = end > last ? last : end;
  const start = days.indexOf(from);
  const stop = days.indexOf(to);
  if (start < 0 || stop < start) return null;
  return { start, span: stop - start + 1, fromBefore: r.localDate < first, goesOn: end > last };
}

/** What a booking does on a day, for the day sheet. */
export function dayRole(
  r: RentalBooking['rental'],
  date: string,
): 'Pick-up and return' | 'Pick-up' | 'Return' | 'Out all day' {
  const end = lastDayOut(r);
  const pickup = r.localDate === date;
  const back = r.returnDate === date || (end === date && r.returnTime === '00:00');
  if (pickup && back) return 'Pick-up and return';
  if (pickup) return 'Pick-up';
  if (back) return 'Return';
  return 'Out all day';
}

/** "5 free", "All free" or "0 free", with its tone. */
export function freeLabel(
  day: Pick<RentalDay, 'free'>,
  itemCount: number,
): { text: string; tone: 'all' | 'some' | 'none' } {
  if (day.free === 0) return { text: '0 free', tone: 'none' };
  if (day.free >= itemCount) return { text: 'All free', tone: 'all' };
  return { text: `${day.free} free`, tone: 'some' };
}

/** "6 · by the day · each takes 2" (RentalBookingsWeek board). */
export function rentalRowLine(
  r: Pick<RentalDays, 'itemCount' | 'guestsPerUnit' | 'hourlyPrice' | 'dailyPrice'>,
): string {
  const by = rentedByLabel(r);
  const rented = by === 'Hour or day' ? 'by the hour or day' : by.toLowerCase();
  return `${r.itemCount} · ${rented} · each takes ${r.guestsPerUnit}`;
}

/** The All tab's month line: items held that day over every rental, "none out" or "6 out". */
export function rentalsOutLine(rentals: readonly RentalDays[], date: string): string | null {
  if (rentals.length === 0) return null;
  const out = rentals.reduce((n, r) => n + (r.days.find((d) => d.date === date)?.out ?? 0), 0);
  return out === 0 ? 'none out' : `${out} out`;
}

/** A rental's day, or null outside the range read. */
export function rentalDay(r: RentalDays, date: string): RentalDay | null {
  return r.days.find((d) => d.date === date) ?? null;
}

/** The first name, for a bar: "Ana" of "Ana Reyes". */
export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? name;
}
