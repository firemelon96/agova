import type { ClosedDate, Departure, Service } from '@agova/validation';
import { addDays, departureTimeLabel, formatLocalDate } from './departures';
import { formatMoney } from './services';

// The New booking dialog's steps (owner decision, 2026-12-09; the NewBookingFlow board). Staff
// pick the trip, then a date and departure, then the guests; the API decides when saving.

export const BOOKING_STEPS = [
  { id: 'trip', title: 'Trip' },
  { id: 'when', title: 'Date and time' },
  { id: 'guests', title: 'Guests' },
  { id: 'price', title: 'Seats and price' },
  { id: 'review', title: 'Review' },
] as const;
export type BookingStepId = (typeof BOOKING_STEPS)[number]['id'];

/** "Step 2 of 5." */
export function stepCounter(step: BookingStepId): string {
  const index = BOOKING_STEPS.findIndex((s) => s.id === step);
  return `Step ${index + 1} of ${BOOKING_STEPS.length}.`;
}

/** How far through the steps, from 0 to 100, for the progress bar. */
export function stepProgress(step: BookingStepId): number {
  const index = BOOKING_STEPS.findIndex((s) => s.id === step);
  return Math.round(((index + 1) / BOOKING_STEPS.length) * 100);
}

/** Services staff can book: every one not archived, by name. */
export function bookableServices(services: readonly Service[]): Service[] {
  return services
    .filter((s) => s.status !== 'ARCHIVED')
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * A trip card's line: "Day tour · shared or private · ₱1,600 per adult", "Package · 3 days ·
 * private only".
 */
export function tripCardLine(
  service: Pick<
    Service,
    'tourType' | 'durationDays' | 'joinerEnabled' | 'adultPrice' | 'privatePrice'
  >,
  currency: string,
): string {
  const kind =
    service.tourType === 'PACKAGE' && service.durationDays !== null
      ? `Package · ${service.durationDays} ${service.durationDays === 1 ? 'day' : 'days'}`
      : service.tourType === 'PACKAGE'
        ? 'Package'
        : 'Day tour';
  const shared = service.joinerEnabled && service.adultPrice !== null;
  const modes = !shared
    ? 'private only'
    : service.privatePrice === null
      ? 'shared'
      : 'shared or private';
  const price = shared
    ? `${formatMoney(service.adultPrice ?? 0, currency)} per adult`
    : service.privatePrice !== null
      ? `${formatMoney(service.privatePrice, currency)} per group`
      : null;
  return [kind, modes, price].filter(Boolean).join(' · ');
}

/** Whether only private groups can book the trip, so a booking is always private. */
export function privateOnly(service: Pick<Service, 'joinerEnabled' | 'adultPrice'>): boolean {
  return !service.joinerEnabled || service.adultPrice === null;
}

/** First and last date of the month `month` (YYYY-MM), kept between `today` and `latest`. */
export function monthRange(
  month: string,
  today: string,
  latest: string,
): { from: string; to: string } | null {
  const first = `${month}-01`;
  const last = addDays(addDays(first, 32).slice(0, 7) + '-01', -1);
  const from = first < today ? today : first;
  const to = last > latest ? latest : last;
  return from <= to ? { from, to } : null;
}

export interface DepartureChoice {
  departure: Departure;
  /** Staff can book it. */
  open: boolean;
  /** "2 of 20 seats left", "Full", "Closed (private trip booked)". */
  status: string;
}

/**
 * A departure as the date step lists it: open, or why not. The same reasons as
 * departureOpenForBooking; the API checks again when saving.
 */
export function departureChoice(d: Departure, now: string): DepartureChoice {
  const status =
    d.status !== 'SCHEDULED'
      ? 'Cancelled'
      : d.startsAt <= now
        ? 'Already left'
        : d.dateClosed
          ? 'Closed'
          : d.isPrivate
            ? 'Private trip booked'
            : d.closedByPackage
              ? 'Closed (private trip booked)'
              : d.seatsLeft <= 0
                ? 'Full'
                : null;
  return {
    departure: d,
    open: status === null,
    status: status ?? `${d.seatsLeft} of ${d.capacity} seats left`,
  };
}

/** The departures of `date`, in time order, each with whether it can be booked. */
export function dayChoices(
  departures: readonly Departure[],
  date: string,
  now: string,
): DepartureChoice[] {
  return departures
    .filter((d) => d.localDate === date)
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
    .map((d) => departureChoice(d, now));
}

/** Dates with a departure staff can book. */
export function openDates(departures: readonly Departure[], now: string): Set<string> {
  return new Set(departures.filter((d) => departureChoice(d, now).open).map((d) => d.localDate));
}

/** "Closed dates can't be picked: 15 Dec (Typhoon), 24 Dec." or null when none. */
export function closedDatesLine(closed: readonly ClosedDate[]): string | null {
  if (closed.length === 0) return null;
  const day = (date: string) =>
    new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short' }).format(
      new Date(`${date}T00:00:00Z`),
    );
  const list = closed
    .map((c) => (c.note.trim() === '' ? day(c.date) : `${day(c.date)} (${c.note.trim()})`))
    .join(', ');
  return `Closed dates can't be picked: ${list}.`;
}

/** "Step 3 of 5. Island hopping Tour A, Mon, 14 Dec 2026, 13:00." */
export function guestsStepSubtitle(serviceName: string, d: Departure): string {
  return `${stepCounter('guests')} ${serviceName}, ${formatLocalDate(d.localDate)}, ${departureTimeLabel(d)}.`;
}
