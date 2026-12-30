import type { RentalOutage, RentalOutageClash } from '@agova/validation';
import { formatLocalDate, todayIn } from './departures';

// A rental's items out of use (ADR-0021 decisions 13-19): what the card and the "Take out of use"
// dialog say (boards OutOfUseRental, OutOfUseTake and OutOfUseClash). The API decides.

/** "1 item", "2 items". */
export function itemsLabel(count: number): string {
  return `${count} ${count === 1 ? 'item' : 'items'}`;
}

const sum = (outages: readonly Pick<RentalOutage, 'count'>[]) =>
  outages.reduce((n, o) => n + o.count, 0);

/** How many are out of use now. */
export function itemsOutNow(outages: readonly RentalOutage[]): number {
  return sum(outages.filter((o) => o.state === 'NOW'));
}

/** How many are out, or planned to be, at the start of `date`. */
export function itemsOutOn(outages: readonly RentalOutage[], date: string): number {
  return sum(
    outages.filter((o) => o.startDate <= date && (o.lastDate === null || o.lastDate >= date)),
  );
}

/** "Fri, 18 Dec" of a calendar date: without its year. */
export function shortDate(date: string): string {
  return formatLocalDate(date).replace(/ \d{4}$/, '');
}

/** "Wed, 16 Dec, 14:10": the time now, in the organization's timezone. */
export function nowLabel(now: Date, timeZone: string): string {
  const time = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(now);
  return `${shortDate(todayIn(timeZone, now))}, ${time}`;
}

/** "Tue, 15 Dec until the end of Fri, 18 Dec 2026". */
export function outagePeriodLabel(
  o: Pick<RentalOutage, 'state' | 'startDate' | 'lastDate'>,
): string {
  const start = formatLocalDate(o.startDate);
  if (o.lastDate === null) {
    return `${o.state === 'PLANNED' ? 'From' : 'Since'} ${start}, until further notice`;
  }
  const end = formatLocalDate(o.lastDate);
  if (o.lastDate === o.startDate) {
    return o.state === 'PLANNED' ? `All of ${end}` : `Until the end of ${end}`;
  }
  const sameYear = o.startDate.slice(0, 4) === o.lastDate.slice(0, 4);
  return `${sameYear ? shortDate(o.startDate) : start} until the end of ${end}`;
}

/**
 * The dialog's line on what taking `count` out does, in three parts, the middle one in bold. Null
 * when more would be out than there are: the API then says why not.
 */
export function afterwardsLine({
  outages,
  itemCount,
  count,
  startDate,
}: {
  outages: readonly RentalOutage[];
  itemCount: number;
  count: number;
  /** Null: from now. */
  startDate: string | null;
}): { before: string; total: string; after: string } | null {
  const already = startDate === null ? itemsOutNow(outages) : itemsOutOn(outages, startDate);
  const out = already + count;
  if (!Number.isInteger(count) || count < 1 || out > itemCount) return null;
  const be = (n: number) => (n === 1 ? 'is' : 'are');
  const when = startDate === null ? 'After this' : `From ${shortDate(startDate)}`;
  const known =
    already === 0
      ? ''
      : `${already} ${be(already)} already out of use${startDate === null ? '' : ' then'}. `;
  const left = itemCount - out;
  return {
    before: `${known}${when}, `,
    total: `${out} of ${itemCount}`,
    after: ` ${be(out)} out of use and ${left === 0 ? 'none' : left} can be rented.`,
  };
}

/** "Only 1 item is free from Fri, 18 Dec at 10:00." */
export function clashHeadline(clash: RentalOutageClash): string {
  const from = `from ${shortDate(clash.localDate)} at ${clash.localTime}`;
  if (clash.free === 0) return `No items are free ${from}.`;
  return `Only ${itemsLabel(clash.free)} ${clash.free === 1 ? 'is' : 'are'} free ${from}.`;
}

/** What staff can do instead: "Take out 1 instead, cancel a booking, or stop before they clash." */
export function clashAdvice(clash: RentalOutageClash): string {
  const options = [
    ...(clash.most > 0 ? [`take out ${clash.most} instead`] : []),
    clash.bookingCount > 0 ? 'cancel a booking' : 'put some back in use',
    ...(clash.lastDate !== null ? ['stop before they clash'] : []),
  ];
  const last = options.pop() ?? '';
  const joined =
    options.length === 0
      ? last
      : `${options.join(', ')}${options.length > 1 ? ',' : ''} or ${last}`;
  const advice = `${joined.charAt(0).toUpperCase()}${joined.slice(1)}.`;
  return clash.bookingCount > 0 ? `${advice} Kumpas never cancels a booking for you.` : advice;
}

/** "3 items · Pending · Thu, 17 Dec 09:00 → Sat, 19 Dec 09:00" */
export function clashBookingLine(b: RentalOutageClash['bookings'][number]): string {
  return [
    itemsLabel(b.count),
    ...(b.status === 'PENDING' ? ['Pending'] : []),
    `${shortDate(b.localDate)} ${b.localTime} → ${shortDate(b.returnDate)} ${b.returnTime}`,
  ].join(' · ');
}

/** "Make Thu, 17 Dec the last day out". */
export function lastDayOutLabel(date: string): string {
  return `Make ${shortDate(date)} the last day out`;
}

/** How a refusal words what is out: a rental's items by time, or rooms by night. */
export interface ClashWords {
  headline: (clash: RentalOutageClash) => string;
  booking: (booking: RentalOutageClash['bookings'][number]) => string;
  lastDate: (date: string) => string;
}
export const ITEM_CLASH_WORDS: ClashWords = {
  headline: clashHeadline,
  booking: clashBookingLine,
  lastDate: lastDayOutLabel,
};
