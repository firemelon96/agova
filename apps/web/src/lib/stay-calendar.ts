import type { Booking, RentalOutage, StayNight, StayNights } from '@agova/validation';
import { holdsSeats } from './calendar';
import { awaitingAnswer } from './bookings';
import { addDays } from './departures';
import { nightName, roomCountLabel } from './stay-booking';

// Accommodation in Bookings Week, Month and the day sheet (ADR-0022; boards StayBookingsWeek,
// StayBookingsMonth, TypeBookingsWeek and TypeBookingsMonth). A bar runs from midday on the
// check-in to midday on the check-out, so one guest can leave the day another arrives.

export type StayBooking = Booking & { stay: NonNullable<Booking['stay']> };

/** The stays among these that hold their rooms, by check-in. */
export function stayBookingsOf(bookings: readonly Booking[]): StayBooking[] {
  return bookings
    .filter((b): b is StayBooking => b.stay !== null && holdsSeats(b.status))
    .sort((a, b) => a.stay.checkIn.localeCompare(b.stay.checkIn));
}

/** A bar over half days: `start` from 0, `end` not included, two to a day. */
export interface HalfDayBar {
  start: number;
  end: number;
  fromBefore: boolean;
  goesOn: boolean;
}

/** From midday on `checkIn` to midday on `checkOut` (null: no end); null outside the week. */
export function stayBar(
  checkIn: string,
  checkOut: string | null,
  days: readonly string[],
): HalfDayBar | null {
  const first = days[0];
  const last = days.at(-1);
  if (!first || !last) return null;
  if (checkIn > last || (checkOut !== null && checkOut < first)) return null;
  const fromBefore = checkIn < first;
  const goesOn = checkOut === null || checkOut > last;
  return {
    start: fromBefore ? 0 : days.indexOf(checkIn) * 2 + 1,
    end: goesOn ? days.length * 2 : days.indexOf(checkOut) * 2 + 1,
    fromBefore,
    goesOn,
  };
}

/** The bar of rooms out of use: whole nights, drawn as a stay that leaves the next morning. */
export function roomsOutBar(
  o: Pick<RentalOutage, 'startDate' | 'lastDate'>,
  days: readonly string[],
): HalfDayBar | null {
  return stayBar(o.startDate, o.lastDate === null ? null : addDays(o.lastDate, 1), days);
}

/** Puts the bars in as few rows as they fit, each in the first row that is free. */
export function packBars<T extends { bar: HalfDayBar }>(items: readonly T[]): T[][] {
  const rows: T[][] = [];
  for (const item of [...items].sort((a, b) => a.bar.start - b.bar.start)) {
    const row = rows.find((r) => r.at(-1)!.bar.end <= item.bar.start);
    if (row) row.push(item);
    else rows.push([item]);
  }
  return rows;
}

/** Whether a stay takes this listing's rooms: its own, or the house's they are part of. */
export function takesRoomsOf(b: StayBooking, r: Pick<StayNights, 'serviceId' | 'houseId'>) {
  return b.stay.serviceId === r.serviceId || b.stay.serviceId === r.houseId;
}

/** "2 rooms · 3 guests at most", or "Entire house · 8 guests at most". */
export function roomRowLine(
  r: Pick<StayNights, 'roomCount' | 'guestsPerRoom' | 'isHouse'>,
): string {
  return `${r.isHouse ? 'Entire house' : roomCountLabel(r.roomCount)} · ${r.guestsPerRoom} ${r.guestsPerRoom === 1 ? 'guest' : 'guests'} at most`;
}

export function stayNight(r: StayNights, date: string): StayNight | null {
  return r.nights.find((n) => n.night === date) ?? null;
}

/** What follows the guest's name on a bar: "2 guests", or "to Sun 20" when it ends later. */
export function barDetail(b: StayBooking, bar: HalfDayBar, listingId = b.stay.serviceId): string {
  const people = b.adults + b.children;
  return [
    // On a room's row, a booking of the whole house.
    ...(b.stay.serviceId === listingId ? [] : [b.stay.serviceName]),
    ...(b.stay.rooms > 1 ? [roomCountLabel(b.stay.rooms)] : []),
    bar.goesOn
      ? `to ${nightName(b.stay.checkOut)}`
      : `${people} ${people === 1 ? 'guest' : 'guests'}`,
  ].join(' · ');
}

/** "request" or "pending" after the name; null once confirmed. */
export function pendingWord(b: StayBooking): 'request' | 'pending' | null {
  return b.status === 'PENDING' ? (awaitingAnswer(b) ? 'request' : 'pending') : null;
}

/** Whether a stay concerns `date`: the check-out day counts, since the guest leaves that day. */
export function stayOn(s: Pick<StayBooking['stay'], 'checkIn' | 'checkOut'>, date: string) {
  return s.checkIn <= date && date <= s.checkOut;
}

/** What a stay does on a day, for the day sheet: "Arrives", "Staying · night 2 of 3", "Leaves". */
export function stayDayRole(
  s: Pick<StayBooking['stay'], 'checkIn' | 'checkOut' | 'nights'>,
  date: string,
): { role: 'Arrives' | 'Staying' | 'Leaves'; detail: string } {
  const nights = `${s.nights} ${s.nights === 1 ? 'night' : 'nights'}`;
  if (date === s.checkIn) return { role: 'Arrives', detail: nights };
  if (date === s.checkOut) return { role: 'Leaves', detail: nights };
  const night = Math.round((Date.parse(date) - Date.parse(s.checkIn)) / 86_400_000) + 1;
  return { role: 'Staying', detail: `night ${night} of ${s.nights}` };
}

/** Whether these rooms are out of use on the night of `date`. */
export function roomsOutOn(o: Pick<RentalOutage, 'startDate' | 'lastDate'>, date: string): boolean {
  return o.startDate <= date && (o.lastDate === null || o.lastDate >= date);
}

/**
 * The All tab's month line: rooms booked or out of use that night, "1/3 rooms". A house made of
 * rooms adds none, as they are counted themselves, unless it is all there is to show.
 */
export function roomsTakenLine(listings: readonly StayNights[], date: string): string | null {
  if (listings.length === 0) return null;
  const counted = listings.filter((r) => !r.isHouse);
  const rooms = counted.length > 0 ? counted : listings;
  const total = rooms.reduce((n, r) => n + r.roomCount, 0);
  const free = rooms.reduce((n, r) => n + (stayNight(r, date)?.free ?? r.roomCount), 0);
  return `${total - free}/${total} ${total === 1 ? 'room' : 'rooms'}`;
}

/** A listing's night in the month: "2 free", "Full", or "Closed". */
export function monthNightLabel(n: Pick<StayNight, 'free' | 'closed'>): string {
  return n.closed ? 'Closed' : n.free === 0 ? 'Full' : `${n.free} free`;
}

export function inSeason(rooms: readonly StayNights[], date: string): boolean {
  return rooms.some((r) => stayNight(r, date)?.season);
}
