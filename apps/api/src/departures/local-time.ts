// Local wall-clock times in an organization's IANA timezone (SAD §11.3, CLAUDE.md rule 9).
// Schedules are written in local time; departures are stored as UTC instants. Uses only Intl.

const DAY_MS = 24 * 60 * 60 * 1000;

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      weekday: 'short',
    });
    formatters.set(timeZone, f);
  }
  return f;
}

const WEEKDAYS: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };

export interface LocalDateTime {
  /** YYYY-MM-DD */
  date: string;
  /** HH:MM, 24-hour */
  time: string;
  /** ISO weekday: 1 is Monday, 7 is Sunday. */
  weekday: number;
}

/** The wall-clock date, time and weekday of `instant` in `timeZone`. */
export function toLocal(instant: Date, timeZone: string): LocalDateTime {
  const parts = Object.fromEntries(
    formatter(timeZone)
      .formatToParts(instant)
      .map((p) => [p.type, p.value]),
  );
  return {
    date: `${parts['year']}-${parts['month']}-${parts['day']}`,
    time: `${parts['hour']}:${parts['minute']}`,
    weekday: WEEKDAYS[parts['weekday'] ?? ''] ?? 0,
  };
}

export class LocalTimeError extends Error {
  constructor(
    public readonly reason: 'nonexistent' | 'ambiguous',
    date: string,
    time: string,
  ) {
    super(
      reason === 'nonexistent'
        ? `${date} ${time} does not exist in this timezone (the clocks skip it).`
        : `${date} ${time} happens twice in this timezone (the clocks repeat it).`,
    );
    this.name = 'LocalTimeError';
  }
}

/**
 * The UTC instant of a local date and time in `timeZone`. A time the clocks skip or repeat
 * (daylight-saving changes) is refused rather than guessed. Asia/Manila has no such changes.
 */
export function fromLocal(date: string, time: string, timeZone: string): Date {
  const [y, mo, d] = date.split('-').map(Number) as [number, number, number];
  const [h, mi] = time.split(':').map(Number) as [number, number];
  // The wall-clock time read as if it were UTC; the real instant is this minus the zone offset.
  const naive = Date.UTC(y, mo - 1, d, h, mi);
  const offsetAt = (instant: number) => {
    const local = toLocal(new Date(instant), timeZone);
    const [ly, lmo, ld] = local.date.split('-').map(Number) as [number, number, number];
    const [lh, lmi] = local.time.split(':').map(Number) as [number, number];
    return Date.UTC(ly, lmo - 1, ld, lh, lmi) - Math.floor(instant / 60000) * 60000;
  };
  // Offsets a day either side cover any single clock change near this time.
  const candidates = new Set([naive - offsetAt(naive - DAY_MS), naive - offsetAt(naive + DAY_MS)]);
  const matches = [...candidates].filter((instant) => {
    const local = toLocal(new Date(instant), timeZone);
    return local.date === date && local.time === time;
  });
  if (matches.length === 0) throw new LocalTimeError('nonexistent', date, time);
  if (matches.length > 1) throw new LocalTimeError('ambiguous', date, time);
  return new Date(matches[0]!);
}

/**
 * The first instant of a local calendar day in `timeZone`. Usually midnight; on a clock-change
 * day that skips or repeats midnight, the earliest moment the local date reads `date`. Found by
 * bisecting over minutes, so it never fails.
 */
export function startOfLocalDay(date: string, timeZone: string): Date {
  const naive = Date.parse(`${date}T00:00:00Z`);
  // UTC offsets lie between -12 and +14 hours.
  let before = naive - 15 * 3600000;
  let after = naive + 15 * 3600000;
  while (after - before > 60000) {
    const mid = before + Math.floor((after - before) / 120000) * 60000;
    if (toLocal(new Date(mid), timeZone).date < date) before = mid;
    else after = mid;
  }
  return new Date(after);
}

/** Every date from `start` to `end` inclusive, as YYYY-MM-DD. */
export function datesBetween(start: string, end: string): string[] {
  const dates: string[] = [];
  const last = Date.parse(`${end}T00:00:00Z`);
  for (let t = Date.parse(`${start}T00:00:00Z`); t <= last; t += DAY_MS) {
    dates.push(new Date(t).toISOString().slice(0, 10));
  }
  return dates;
}

/** ISO weekday (1 Monday … 7 Sunday) of a calendar date. */
export function weekdayOf(date: string): number {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return day === 0 ? 7 : day;
}

/** The instants from the start of local date `from` up to the start of the day after `to`. */
export function localRange(from: string, to: string, timeZone: string): { gte: Date; lt: Date } {
  const dayAfter = new Date(Date.parse(`${to}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
  return { gte: startOfLocalDay(from, timeZone), lt: startOfLocalDay(dayAfter, timeZone) };
}
