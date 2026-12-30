import type { Booking, RentalDay, RentalDays, RentalOutage } from '@agova/validation';
import { holdsSeats } from './calendar';
import { addDays } from './departures';
import { shortDate } from './rental-outages';
import { rentedByLabel } from './service-list';

// Rentals in Bookings Week, Month and the day sheet (ADR-0021 task 8; boards RentalBookingsWeek,
// RentalBookingsMonth, and TypeBookingsWeek and TypeBookingsMonth on the All tab).

export type RentalBooking = Booking & { rental: NonNullable<Booking['rental']> };

/** The rental bookings among these that hold their items, by pick-up. */
export function rentalBookingsOf(bookings: readonly Booking[]): RentalBooking[] {
  return bookings
    .filter((b): b is RentalBooking => b.rental !== null && holdsSeats(b.status))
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

export interface WeekBar {
  start: number;
  span: number;
  fromBefore: boolean;
  goesOn: boolean;
}

/** The days from `begin` to `end` (null: no end), cut at the week's edges; null for none. */
function weekBar(begin: string, end: string | null, days: readonly string[]): WeekBar | null {
  const first = days[0];
  const last = days.at(-1);
  if (!first || !last) return null;
  if ((end !== null && end < first) || begin > last) return null;
  const goesOn = end === null || end > last;
  const start = days.indexOf(begin < first ? first : begin);
  const stop = days.indexOf(goesOn ? last : end);
  if (start < 0 || stop < start) return null;
  return { start, span: stop - start + 1, fromBefore: begin < first, goesOn };
}

/** A booking's bar in the week: the days its items are out. Null when that is none of them. */
export function rentalBar(r: RentalBooking['rental'], days: readonly string[]): WeekBar | null {
  return weekBar(r.localDate, lastDayOut(r), days);
}

/** The bar of items out of use (ADR-0021 decision 19; board OutOfUseWeek). */
export function outageBar(
  o: Pick<RentalOutage, 'startDate' | 'lastDate'>,
  days: readonly string[],
): WeekBar | null {
  return weekBar(o.startDate, o.lastDate, days);
}

/** Whether these items are out of use at some point on `date`. */
export function outageOn(o: Pick<RentalOutage, 'startDate' | 'lastDate'>, date: string): boolean {
  return o.startDate <= date && (o.lastDate === null || o.lastDate >= date);
}

/** "Tue → Fri" within the week shown, "Tue, 15 Dec → Fri" from before it, or with no end. */
export function outageSpan(
  o: Pick<RentalOutage, 'startDate' | 'lastDate'>,
  days: readonly string[],
): string {
  const day = (date: string) =>
    days.includes(date) ? shortDate(date).slice(0, 3) : shortDate(date);
  if (o.lastDate === null) return `${day(o.startDate)} → further notice`;
  if (o.lastDate === o.startDate) return day(o.startDate);
  return `${day(o.startDate)} → ${day(o.lastDate)}`;
}

/** "until the end of Fri, 18 Dec", for the day sheet. */
export function outageUntil(o: Pick<RentalOutage, 'state' | 'lastDate'>): string {
  if (o.lastDate === null) return 'until further notice';
  // Items put back early did not stay out to the end of the day.
  return `until ${o.state === 'PAST' ? '' : 'the end of '}${shortDate(o.lastDate)}`;
}

/** "1 out of use", or null for none. */
export function outOfUseLabel(day: Pick<RentalDay, 'outOfUse'> | null): string | null {
  return day && day.outOfUse > 0 ? `${day.outOfUse} out of use` : null;
}

/** The most items out of use on `date`, added up over every rental. */
export function outOfUseTotal(rentals: readonly RentalDays[], date: string): number {
  return rentals.reduce((n, r) => n + (rentalDay(r, date)?.outOfUse ?? 0), 0);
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
