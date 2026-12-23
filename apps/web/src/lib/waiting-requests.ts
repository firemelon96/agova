import { type DepartureBooking as Booking } from './bookings';
import { formatInstant, partyLabel } from './bookings';
import { departureTimeLabel, formatLocalDate } from './departures';

/** One guest's request as the top bar's bell lists it, already worded for the business. */
export interface RequestItem {
  id: string;
  guestName: string;
  /** "Island hopping, Mon 14 Dec 2026 at 06:00 · 2 adults". */
  trip: string;
  /** "Answer by 14 Dec, 09:00", or null without a deadline. */
  answerBy: string | null;
}

/** What the bell shows: the requests, or that they could not be read. */
export type WaitingRequestList =
  { state: 'ok'; items: RequestItem[]; truncated: boolean } | { state: 'unavailable' };

/**
 * Guests' requests waiting for an answer (ADR-0004 decision 3), worded in the organization's
 * timezone, the one to answer soonest first as the API gives them (owner request 2026-12-22: in
 * the top bar's bell, in place of the notice on Bookings).
 */
export function requestItems(bookings: readonly Booking[], timeZone: string): RequestItem[] {
  return bookings.map((b) => ({
    id: b.id,
    guestName: b.guest.name,
    trip: `${b.departure.serviceName}, ${formatLocalDate(b.departure.localDate)} at ${departureTimeLabel(b.departure)} · ${partyLabel(b)}`,
    answerBy: b.holdExpiresAt ? `Answer by ${formatInstant(b.holdExpiresAt, timeZone)}` : null,
  }));
}
