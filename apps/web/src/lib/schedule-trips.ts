import { addDays } from './departures';

/** The weekday of a calendar date, 1 (Monday) to 7 (Sunday). */
function weekdayOf(date: string): number {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return day === 0 ? 7 : day;
}

/**
 * What a schedule adds, before the API skips times already scheduled or past (TransferSchedule
 * board): the days in `from`..`to` (or `from` alone) on the chosen weekdays, and the distinct
 * times. Null while the dates are not a range.
 */
export function scheduleCount({
  from,
  to,
  weekdays,
  times,
}: {
  from: string;
  to: string;
  weekdays: readonly number[];
  times: readonly string[];
}): { days: number; perDay: number; trips: number } | null {
  const date = /^\d{4}-\d{2}-\d{2}$/;
  if (!date.test(from) || (to !== '' && !date.test(to))) return null;
  const last = to === '' ? from : to;
  if (last < from) return null;
  let days = 0;
  // A bounded walk: the API takes at most 92 days.
  for (let d = from, i = 0; d <= last && i < 400; d = addDays(d, 1), i++) {
    if (weekdays.includes(weekdayOf(d))) days++;
  }
  const perDay = new Set(times.filter((t) => /^\d{2}:\d{2}$/.test(t))).size;
  return { days, perDay, trips: days * perDay };
}

/** "This adds 62 trips: 31 days, 2 a day." */
export function scheduleCountLabel(count: { days: number; perDay: number; trips: number }): string {
  const trips = `${count.trips} ${count.trips === 1 ? 'trip' : 'trips'}`;
  const days = `${count.days} ${count.days === 1 ? 'day' : 'days'}`;
  return `This adds ${trips}: ${days}, ${count.perDay} a day.`;
}
