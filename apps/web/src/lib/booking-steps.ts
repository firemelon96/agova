import { hasPrivateOption, type ClosedDate, type Departure, type Service } from '@agova/validation';
import { addDays, departureTimeLabel, formatLocalDate } from './departures';
import { bookedInBookings } from './service-types';
import { formatMoney, privatePriceLabel } from './services';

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
  return bookedInBookings(services)
    .filter((s) => s.status !== 'ARCHIVED')
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * A trip card's line: "Day tour · shared or private · ₱1,600 per adult", "Package · 3 days ·
 * private only", "Transfer · Puerto Princesa to El Nido · seats or whole vehicle · ₱700 per
 * adult" (ADR-0020).
 */
export function tripCardLine(
  service: Pick<
    Service,
    | 'tourType'
    | 'durationDays'
    | 'joinerEnabled'
    | 'adultPrice'
    | 'privatePrice'
    | 'privateTiers'
    | 'kind'
    | 'routeFrom'
    | 'routeTo'
  >,
  currency: string,
): string {
  const transfer = service.kind === 'TRANSFER';
  const kind = transfer
    ? `Transfer · ${service.routeFrom ?? ''} to ${service.routeTo ?? ''}`
    : service.tourType === 'PACKAGE' && service.durationDays !== null
      ? `Package · ${service.durationDays} ${service.durationDays === 1 ? 'day' : 'days'}`
      : service.tourType === 'PACKAGE'
        ? 'Package'
        : 'Day tour';
  const shared = service.joinerEnabled && service.adultPrice !== null;
  const modes = !shared
    ? transfer
      ? 'whole vehicle only'
      : 'private only'
    : !hasPrivateOption(service)
      ? transfer
        ? 'seats'
        : 'shared'
      : transfer
        ? 'seats or whole vehicle'
        : 'shared or private';
  const privatePrice = privatePriceLabel(service, currency);
  const price = shared
    ? `${formatMoney(service.adultPrice ?? 0, currency)} per adult`
    : privatePrice !== null
      ? `${privatePrice} per group`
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
            ? d.serviceKind === 'TRANSFER'
              ? 'Whole vehicle booked'
              : 'Private trip booked'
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

export interface SeatCheck {
  /** The party fits: staff can go on. */
  ok: boolean;
  message: string;
}

const seatWord = (n: number) => (n === 1 ? '1 seat is' : `${n} seats are`);

/** "Mon, 14 Dec 2026 at 13:00". */
export function departureWhen(d: Pick<Departure, 'localDate' | 'localTime'>): string {
  return `${formatLocalDate(d.localDate)} at ${d.localTime}`;
}

/**
 * The seats check before the price (the NewBookingFlow board): the departure as read again just
 * now against the party, with `before` as it was when staff picked it. The same reasons the API
 * gives; it checks again when the booking is confirmed, and seats are held only then.
 */
export function seatCheck(
  fresh: Departure | null,
  before: Departure,
  party: { people: number; isPrivate: boolean },
  now: string,
): SeatCheck {
  const back = 'Go back to change the party or the departure.';
  if (fresh === null) {
    return { ok: false, message: `This departure is no longer listed. ${back}` };
  }
  const choice = departureChoice(fresh, now);
  const bookedMeanwhile = fresh.seatsTaken > before.seatsTaken || fresh.isPrivate;
  if (!choice.open) {
    return {
      ok: false,
      message: bookedMeanwhile
        ? `Someone booked while you were filling this in. ${back}`
        : `This departure can no longer be booked (${choice.status.toLowerCase()}). ${back}`,
    };
  }
  if (party.isPrivate) {
    const whole = fresh.serviceKind === 'TRANSFER' ? 'The whole vehicle' : 'A private trip';
    if (fresh.seatsTaken > 0) {
      return {
        ok: false,
        message: bookedMeanwhile
          ? `Someone booked while you were filling this in. ${whole} needs every seat free. ${back}`
          : `This departure already has bookings. ${whole} needs every seat free. ${back}`,
      };
    }
    if (party.people > fresh.capacity) {
      return {
        ok: false,
        message: `This departure has ${fresh.capacity} seats, fewer than the group of ${party.people}. ${back}`,
      };
    }
    return {
      ok: true,
      message: `All ${fresh.capacity} seats are free on ${departureWhen(fresh)}. Seats are held only when you confirm.`,
    };
  }
  if (party.people > fresh.seatsLeft) {
    return {
      ok: false,
      message: bookedMeanwhile
        ? `Someone booked while you were filling this in. Only ${seatWord(fresh.seatsLeft)} left now. ${back}`
        : `Only ${seatWord(fresh.seatsLeft)} left on the ${fresh.localTime} departure. ${back}`,
    };
  }
  return {
    ok: true,
    message: `${seatWord(fresh.seatsLeft)} free on ${departureWhen(fresh)}. Seats are held only when you confirm.`,
  };
}

/** After saving: "5 of 20 seats are left on that departure." */
export function seatsLeftLine(d: Pick<Departure, 'seatsLeft' | 'capacity' | 'isPrivate'>): string {
  if (d.isPrivate) return 'The group has every seat on that departure.';
  return `${d.seatsLeft} of ${d.capacity} ${d.capacity === 1 ? 'seat is' : 'seats are'} left on that departure.`;
}
