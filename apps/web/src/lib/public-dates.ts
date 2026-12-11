import type { PublicDeparture, PublicService } from '@agova/validation';
import { addDays } from './departures';
import { departureOffer } from './public-availability';

// Choosing a date on the public tour page (ADR-0015 decision 7): a row of date cards and a date
// picker, then the day's start times. Dates are calendar dates in the business's timezone.

/** Date cards shown at once. */
export const DATE_CARDS = 14;

/** ISO weekday (1 Monday … 7 Sunday) of a calendar date. */
export function weekdayOf(date: string): number {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return day === 0 ? 7 : day;
}

/**
 * The date cards' first and last date, and the date chosen. A chosen date outside the cards asked
 * for moves the cards to start on it. Dates before today or past `last` are not chosen.
 */
export function dateWindow(
  today: string,
  last: string,
  asked: { from?: string | undefined; date?: string | undefined },
): { from: string; to: string; date: string | null } {
  const inRange = (d: string | undefined): d is string =>
    d !== undefined && d >= today && d <= last;
  const date = inRange(asked.date) ? asked.date : null;
  let from = inRange(asked.from) ? asked.from : today;
  if (date !== null && (date < from || date > addDays(from, DATE_CARDS - 1))) from = date;
  const end = addDays(from, DATE_CARDS - 1);
  return { from, to: end < last ? end : last, date };
}

export type DayState = 'open' | 'full' | 'closed';

export interface DaySummary {
  date: string;
  /**
   * open: a start can be booked online; full: starts, none bookable online; closed: no starts, or
   * every start closed by a private package.
   */
  state: DayState;
  /** Starts that can be booked online. */
  bookable: number;
}

/** What each date card says, from the departures listed for the cards' dates. */
export function daySummaries(
  from: string,
  to: string,
  departures: readonly PublicDeparture[],
  service: Pick<PublicService, 'joinerEnabled'>,
): DaySummary[] {
  const days: DaySummary[] = [];
  for (let date = from; date <= to; date = addDays(date, 1)) {
    const starts = departures.filter((d) => d.localDate === date);
    const bookable = starts.filter((d) => {
      const offer = departureOffer(service, d);
      return offer.shared || offer.private;
    }).length;
    // Every start closed by a private package (ADR-0014 decision 5) reads as closed, not full.
    const open = starts.filter((d) => !d.closed).length;
    days.push({
      date,
      state: bookable > 0 ? 'open' : open > 0 ? 'full' : 'closed',
      bookable,
    });
  }
  return days;
}

/**
 * The first date a package started on `date` covers and its last: the start plus the package's
 * days less one (ADR-0015 decision 5). A day tour covers its date only.
 */
export function tripDates(
  service: Pick<PublicService, 'tourType' | 'durationDays'>,
  date: string,
): { start: string; end: string } {
  const days = service.tourType === 'PACKAGE' ? (service.durationDays ?? 1) : 1;
  return { start: date, end: addDays(date, Math.max(1, days) - 1) };
}

/** A calendar date as the date picker's Date: local midnight in the browser. */
export function toPickerDate(date: string): Date {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(y, m - 1, d);
}

/** The date picker's Date back as a calendar date. */
export function fromPickerDate(value: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
}

/** "Mon" and "1 Mar" for a date card. */
export function cardLabel(date: string): { weekday: string; day: string; month: string } {
  const at = new Date(`${date}T00:00:00Z`);
  const part = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...options }).format(at);
  return {
    weekday: part({ weekday: 'short' }),
    day: part({ day: 'numeric' }),
    month: part({ month: 'short' }),
  };
}
