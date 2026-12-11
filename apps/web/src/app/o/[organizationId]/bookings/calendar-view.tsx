import { BOOKINGS_LIST_MAX } from '@agova/validation';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import { getBookings } from '@/lib/bookings';
import {
  addMonths,
  formatMonth,
  formatWeek,
  localNow,
  monthGrid,
  monthOf,
  weekStart,
} from '@/lib/calendar';
import { addDays } from '@/lib/departures';
import { BookingsCalendar } from './bookings-calendar';

/**
 * The bookings month or week calendar (owner decisions, 2026-12-07 and 2026-12-09). The page's
 * URL picks the range (`?view=month&month=YYYY-MM` or `?view=week&date=YYYY-MM-DD`, with
 * `&cancelled=1`); the bookings are read here, on the server, and drawn by FullCalendar.
 */
export async function CalendarView({
  apiBaseUrl,
  cookieHeader,
  organization,
  view,
  date,
  today,
  earliest,
  latest,
  showCancelled,
  toolbar,
}: {
  apiBaseUrl: string;
  cookieHeader: string | null;
  organization: { id: string; currency: string; timezone: string };
  view: 'month' | 'week';
  /** The first of the month for `month`; any day of the week for `week`. */
  date: string;
  today: string;
  earliest: string;
  latest: string;
  showCancelled: boolean;
  toolbar: ReactNode;
}) {
  const range =
    view === 'month'
      ? { from: monthGrid(monthOf(date))[0]!, to: monthGrid(monthOf(date)).at(-1)! }
      : { from: weekStart(date), to: addDays(weekStart(date), 6) };
  const bookings = await getBookings(apiBaseUrl, cookieHeader, organization.id, range);
  if (bookings.state === 'signed-out') redirect('/sign-in');

  const base = `/o/${organization.id}/bookings`;
  const link = (d: string, cancelled = showCancelled) =>
    `${base}?${new URLSearchParams({
      view,
      ...(view === 'month' ? { month: monthOf(d) } : { date: d }),
      ...(cancelled ? { cancelled: '1' } : {}),
    })}`;
  const month = monthOf(date);
  // The page accepts months from earliest's month and dates from earliest: the previous week
  // opens on earliest when its Sunday falls before it.
  const prevStart = view === 'month' ? `${addMonths(month, -1)}-01` : addDays(weekStart(date), -7);
  const hasPrev =
    view === 'month' ? monthOf(prevStart) >= monthOf(earliest) : addDays(prevStart, 6) >= earliest;
  const prev = view === 'week' && prevStart < earliest ? earliest : prevStart;
  const next = view === 'month' ? `${addMonths(month, 1)}-01` : addDays(weekStart(date), 7);
  const showsToday =
    view === 'month' ? month === monthOf(today) : weekStart(date) === weekStart(today);
  const unit = view === 'month' ? 'month' : 'week';

  return (
    <BookingsCalendar
      organizationId={organization.id}
      currency={organization.currency}
      view={view}
      date={view === 'month' ? `${month}-01` : weekStart(date)}
      today={today}
      latest={latest}
      now={localNow(organization.timezone)}
      bookings={bookings.state === 'ok' ? bookings.bookings : null}
      showCancelled={showCancelled}
      toolbar={toolbar}
    >
      <nav
        aria-label={view === 'month' ? 'Months' : 'Weeks'}
        className="flex items-center justify-between gap-2"
      >
        {hasPrev ? (
          <Button asChild variant="ghost" size="sm">
            <Link href={link(prev)} aria-label={`Previous ${unit}`}>
              ← <span className="hidden sm:inline">Previous {unit}</span>
            </Link>
          </Button>
        ) : (
          <span />
        )}
        <h2 className="text-base font-semibold" data-testid="calendar-title">
          {view === 'month' ? formatMonth(month) : formatWeek(weekStart(date))}
        </h2>
        <div className="flex gap-1">
          {!showsToday && (
            <Button asChild variant="ghost" size="sm">
              <Link href={link(today)}>Today</Link>
            </Button>
          )}
          {next <= latest && (
            <Button asChild variant="ghost" size="sm">
              <Link href={link(next)} aria-label={`Next ${unit}`}>
                <span className="hidden sm:inline">Next {unit}</span> →
              </Link>
            </Button>
          )}
        </div>
      </nav>
      <div className="flex justify-end">
        <Link
          href={link(date, !showCancelled)}
          data-testid="calendar-cancelled-toggle"
          className="text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
        >
          {showCancelled ? 'Hide cancelled' : 'Show cancelled'}
        </Link>
      </div>
      {bookings.state !== 'ok' ? (
        <Notice tone="error">
          We could not load these bookings right now. Please try again shortly.
        </Notice>
      ) : (
        bookings.truncated && (
          <Notice tone="info">
            Showing the first {BOOKINGS_LIST_MAX} bookings of these weeks. Open a day for the rest.
          </Notice>
        )
      )}
    </BookingsCalendar>
  );
}
