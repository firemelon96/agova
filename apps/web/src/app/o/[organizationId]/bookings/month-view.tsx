import { BOOKINGS_LIST_MAX, type Booking } from '@agova/validation';
import { Globe } from 'lucide-react';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import { bookingStatusLabel, getBookings, sourceLabel } from '@/lib/bookings';
import {
  addMonths,
  bookingsByDay,
  EVENTS_PER_DAY,
  eventPeople,
  eventTone,
  formatMonth,
  monthGrid,
  monthOf,
  type EventTone,
} from '@/lib/calendar';
import { formatLocalDate } from '@/lib/departures';
import { cn } from '@/lib/utils';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const TONE_CLASSES: Record<EventTone, string> = {
  confirmed: 'border-primary/30 bg-primary/10 text-foreground',
  pending: 'border-warning/40 bg-warning-subtle text-warning-text',
  done: 'border-border bg-muted text-muted-foreground',
  problem: 'border-destructive/30 bg-destructive-subtle text-destructive-text',
  cancelled: 'border-dashed border-border bg-transparent text-muted-foreground line-through',
};

function eventLabel(b: Booking): string {
  const people = eventPeople(b);
  return [
    b.departure.localTime,
    b.departure.serviceName,
    b.guest.name,
    `${people} ${people === 1 ? 'person' : 'people'}${b.isPrivate ? ', private' : ''}`,
    bookingStatusLabel(b.status),
    sourceLabel(b.source),
  ].join(', ');
}

/**
 * The bookings month calendar (owner decisions, 2026-12-07): each booking is an event on its
 * departure's local day, linking to the booking. Wide screens show up to three a day and
 * "+N more"; narrow ones show how many, and the day opens the manifest.
 */
export async function MonthView({
  apiBaseUrl,
  cookieHeader,
  organization,
  month,
  today,
  showCancelled,
}: {
  apiBaseUrl: string;
  cookieHeader: string | null;
  organization: { id: string };
  month: string;
  today: string;
  showCancelled: boolean;
}) {
  const grid = monthGrid(month);
  const bookings = await getBookings(apiBaseUrl, cookieHeader, organization.id, {
    from: grid[0]!,
    to: grid[grid.length - 1]!,
  });
  if (bookings.state === 'signed-out') redirect('/sign-in');

  const base = `/o/${organization.id}/bookings`;
  const monthLink = (m: string, cancelled = showCancelled) =>
    `${base}?${new URLSearchParams({ view: 'month', month: m, ...(cancelled ? { cancelled: '1' } : {}) })}`;
  const dayLink = (d: string) => `${base}?${new URLSearchParams({ date: d })}`;
  const days = bookings.state === 'ok' ? bookingsByDay(bookings.bookings, showCancelled) : null;
  const thisMonth = monthOf(today);

  return (
    <>
      <nav aria-label="Months" className="flex items-center justify-between gap-2">
        <Button asChild variant="ghost" size="sm">
          <Link href={monthLink(addMonths(month, -1))} aria-label="Previous month">
            ← <span className="hidden sm:inline">Previous month</span>
          </Link>
        </Button>
        <h2 className="text-base font-semibold" data-testid="calendar-month">
          {formatMonth(month)}
        </h2>
        <div className="flex gap-1">
          {month !== thisMonth && (
            <Button asChild variant="ghost" size="sm">
              <Link href={monthLink(thisMonth)}>Today</Link>
            </Button>
          )}
          <Button asChild variant="ghost" size="sm">
            <Link href={monthLink(addMonths(month, 1))} aria-label="Next month">
              <span className="hidden sm:inline">Next month</span> →
            </Link>
          </Button>
        </div>
      </nav>
      <div className="flex justify-end">
        <Link
          href={monthLink(month, !showCancelled)}
          data-testid="calendar-cancelled-toggle"
          className="text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
        >
          {showCancelled ? 'Hide cancelled' : 'Show cancelled'}
        </Link>
      </div>
      {days === null ? (
        <Notice tone="error">
          We could not load this month&apos;s bookings right now. Please try again shortly.
        </Notice>
      ) : (
        <div className="grid gap-3">
          {bookings.state === 'ok' && bookings.truncated && (
            <Notice tone="info">
              Showing the first {BOOKINGS_LIST_MAX} bookings of these weeks. Open a day for the
              rest.
            </Notice>
          )}
          <div className="grid grid-cols-7 gap-px overflow-hidden rounded-lg border bg-border">
            {WEEKDAYS.map((w) => (
              <div
                key={w}
                aria-hidden="true"
                className="bg-muted px-1 py-1.5 text-center text-xs font-medium text-muted-foreground"
              >
                {w}
              </div>
            ))}
            {grid.map((date) => {
              const list = days.get(date) ?? [];
              const inMonth = monthOf(date) === month;
              const isToday = date === today;
              const count = `${list.length} booking${list.length === 1 ? '' : 's'}`;
              return (
                <div
                  key={date}
                  data-testid="calendar-day"
                  data-date={date}
                  className={cn(
                    'grid min-h-16 min-w-0 content-start gap-1 p-1 sm:min-h-28 sm:p-1.5',
                    inMonth ? 'bg-background' : 'bg-muted/60',
                  )}
                >
                  <Link
                    href={dayLink(date)}
                    aria-label={`${formatLocalDate(date)}: ${count}`}
                    className="flex items-center justify-between gap-1 rounded-sm focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
                  >
                    <span
                      className={cn(
                        'grid size-6 place-items-center rounded-full text-xs tabular-nums',
                        isToday
                          ? 'bg-primary font-semibold text-primary-foreground'
                          : inMonth
                            ? 'text-foreground'
                            : 'text-muted-foreground',
                      )}
                    >
                      {Number(date.slice(8))}
                    </span>
                    {list.length > 0 && (
                      <span
                        data-testid="calendar-day-count"
                        className="rounded-full bg-primary/10 px-1.5 text-xs font-medium text-primary tabular-nums sm:hidden"
                      >
                        {list.length}
                      </span>
                    )}
                  </Link>
                  {list.length > 0 && (
                    <ul className="hidden min-w-0 gap-1 sm:grid">
                      {list.slice(0, EVENTS_PER_DAY).map((b) => (
                        <li key={b.id} className="min-w-0">
                          <Link
                            href={`${base}/${b.id}`}
                            title={eventLabel(b)}
                            aria-label={eventLabel(b)}
                            data-testid="calendar-event"
                            className={cn(
                              'flex min-w-0 items-center gap-1 overflow-hidden rounded-sm border px-1 py-0.5 text-xs leading-tight hover:brightness-95 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none',
                              TONE_CLASSES[eventTone(b.status)],
                            )}
                          >
                            <span className="shrink-0 font-mono tabular-nums">
                              {b.departure.localTime}
                            </span>
                            <span className="min-w-0 flex-1 truncate">{b.guest.name}</span>
                            <span className="shrink-0 tabular-nums">· {eventPeople(b)}</span>
                            {b.source === 'ONLINE' && (
                              <Globe aria-hidden="true" className="size-3 shrink-0" />
                            )}
                          </Link>
                        </li>
                      ))}
                      {list.length > EVENTS_PER_DAY && (
                        <li>
                          <Link
                            href={dayLink(date)}
                            data-testid="calendar-more"
                            className="block rounded-sm px-1 text-xs font-medium text-primary hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
                          >
                            +{list.length - EVENTS_PER_DAY} more
                          </Link>
                        </li>
                      )}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1">
              <Globe aria-hidden="true" className="size-3" /> Online booking
            </span>
            <span className="sm:hidden">Tap a day to see its bookings.</span>
          </p>
        </div>
      )}
    </>
  );
}
