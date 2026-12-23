import { type DepartureBooking as Booking } from './bookings';
import { awaitingAnswer, bookingStatusLabel, partyLabel, privateWord } from './bookings';
import { addDays, departureTimeLabel } from './departures';

// The bookings List table by type (owner decisions, 2026-12-22; board TypeBookingsList): each
// type words its own When, What and Party. A transfer's time is its departure time, not a pick-up
// time (ADR-0020). Pure functions.

type RowBooking = Pick<
  Booking,
  'adults' | 'children' | 'infants' | 'isPrivate' | 'seatsHeld' | 'departure'
>;

const SHORT = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'UTC',
  weekday: 'short',
  day: 'numeric',
  month: 'short',
});
const DAY = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric' });
const at = (date: string) => new Date(`${date}T00:00:00Z`);

/** "Mon 14 Dec". */
export function shortDate(date: string): string {
  return SHORT.format(at(date));
}

/**
 * When the booking runs: "Mon 14 Dec · 06:00" (or the period's name) for a day tour or a transfer,
 * "Mon 14 – Wed 16 Dec · 3 days" for a package, across months "Wed 30 Dec – Fri 1 Jan · 3 days".
 * `days` is the package's length, 1 for anything else.
 */
export function whenText(b: Pick<RowBooking, 'departure'>, days = 1): string {
  const start = b.departure.localDate;
  if (days <= 1) return `${shortDate(start)} · ${departureTimeLabel(b.departure)}`;
  const end = addDays(start, days - 1);
  const from = start.slice(0, 7) === end.slice(0, 7) ? DAY.format(at(start)) : shortDate(start);
  return `${from} – ${shortDate(end)} · ${days} days`;
}

/**
 * Who is on it: a tour's party ("2 adults, 1 child", with " · private" for a private tour), a
 * shared transfer's seats ("3 seats"), or the people on a whole-vehicle transfer ("6 people").
 */
export function partyText(b: RowBooking): string {
  if (b.departure.serviceKind === 'TRANSFER') {
    if (b.isPrivate) {
      const people = b.adults + b.children + b.infants;
      return `${people} ${people === 1 ? 'person' : 'people'}`;
    }
    return `${b.seatsHeld} ${b.seatsHeld === 1 ? 'seat' : 'seats'}`;
  }
  return `${partyLabel(b)}${b.isPrivate ? ` · ${privateWord(b)}` : ''}`;
}

/** Under the service's name: a transfer's route and how it travels; null for a tour. */
export function routeText(b: Pick<RowBooking, 'isPrivate' | 'departure'>): string | null {
  const { routeFrom, routeTo } = b.departure;
  if (routeFrom === null || routeTo === null) return null;
  return `${routeFrom} to ${routeTo} · ${b.isPrivate ? 'whole vehicle' : 'shared'}`;
}

/** The Status column: "Request" for a guest's request waiting for an answer, else the status. */
export function statusText(b: Pick<Booking, 'status' | 'request'>): string {
  return awaitingAnswer(b) ? 'Request' : bookingStatusLabel(b.status);
}
