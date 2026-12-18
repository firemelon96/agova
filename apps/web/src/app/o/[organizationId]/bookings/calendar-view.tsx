import { BOOKINGS_LIST_MAX } from '@agova/validation';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import { getBookings } from '@/lib/bookings';
import {
  addMonths,
  closedDayNotes,
  formatMonth,
  formatWeek,
  localNow,
  monthGrid,
  monthOf,
  type StatusFilter,
  weekStart,
} from '@/lib/calendar';
import { addDays, getDepartures } from '@/lib/departures';
import { getClosedDates, getServices } from '@/lib/services';
import { BookingsCalendar } from './bookings-calendar';
import { CalendarFilters } from './calendar-filters';

/**
 * The bookings month or week calendar (owner decisions, 2026-12-07 and 2026-12-09). The page's
 * URL picks the range (`?view=month&month=YYYY-MM` or `?view=week&date=YYYY-MM-DD`, with
 * `&service=<id>` and `&status=all|<STATUS>`); the bookings are read here, on the server, and
 * drawn by FullCalendar.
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
  serviceParam,
  status,
  heading,
  requests,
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
  /** `?service=` as asked; used only when it names one of the organization's services. */
  serviceParam: string | undefined;
  status: StatusFilter;
  heading: { title: string; description: string };
  requests: ReactNode;
  toolbar: ReactNode;
}) {
  const range =
    view === 'month'
      ? { from: monthGrid(monthOf(date))[0]!, to: monthGrid(monthOf(date)).at(-1)! }
      : { from: weekStart(date), to: addDays(weekStart(date), 6) };
  const services = await getServices(apiBaseUrl, cookieHeader, organization.id);
  if (services.state === 'signed-out') redirect('/sign-in');
  const all = services.state === 'ok' ? services.services : [];
  const serviceList = all
    .map((s) => ({ id: s.id, name: s.name }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const serviceId = serviceList.some((s) => s.id === serviceParam) ? serviceParam! : null;
  // Package tours show on every day of the trip (ADR-0014): read from far enough back to catch
  // a package that set off before the first day shown.
  const packageDays = Object.fromEntries(
    all.flatMap((s) =>
      s.tourType === 'PACKAGE' && s.durationDays ? [[s.id, s.durationDays] as const] : [],
    ),
  );
  const longest = Math.max(1, ...Object.values(packageDays));
  // Closed dates of the tours shown (ADR-0015): the one filtered, or every tour not archived.
  // A tour whose dates cannot be read is left unmarked; the API still refuses bookings on them.
  const closedFor = all.filter((s) => (serviceId ? s.id === serviceId : s.status !== 'ARCHIVED'));
  const from = addDays(range.from, 1 - longest);
  const [bookings, closed, departures] = await Promise.all([
    getBookings(apiBaseUrl, cookieHeader, organization.id, {
      from,
      to: range.to,
      ...(serviceId ? { serviceId } : {}),
    }),
    Promise.all(
      closedFor.map(async (s) => {
        const r = await getClosedDates(apiBaseUrl, cookieHeader, organization.id, s.id, range);
        return { serviceName: s.name, closedDates: r.state === 'ok' ? r.closedDates : [] };
      }),
    ),
    // Seats of the departures, for the booking preview; left out if they cannot be read.
    getDepartures(apiBaseUrl, cookieHeader, organization.id, {
      from,
      to: range.to,
      ...(serviceId ? { serviceId } : {}),
    }),
  ]);
  if (bookings.state === 'signed-out') redirect('/sign-in');
  const closedDays = Object.fromEntries(closedDayNotes(closed, serviceId !== null));
  const seats = Object.fromEntries(
    departures.state === 'ok'
      ? departures.departures.flatMap((d) =>
          d.id ? [[d.id, { capacity: d.capacity, seatsTaken: d.seatsTaken }] as const] : [],
        )
      : [],
  );

  const base = `/o/${organization.id}/bookings`;
  const place = (d: string) => ({
    view,
    ...(view === 'month' ? { month: monthOf(d) } : { date: d }),
  });
  const link = (d: string, filters = true) =>
    `${base}?${new URLSearchParams({
      ...place(d),
      ...(filters && serviceId ? { service: serviceId } : {}),
      ...(filters && status !== 'active' ? { status } : {}),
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
      status={status}
      packageDays={packageDays}
      closedDays={closedDays}
      seats={seats}
      timezone={organization.timezone}
      rangeLabel={view === 'month' ? formatMonth(month) : formatWeek(weekStart(date))}
      filtered={serviceId !== null || status !== 'active'}
      clearHref={link(date, false)}
      heading={heading}
      requests={requests}
      toolbar={toolbar}
      navigation={
        <nav
          aria-label={view === 'month' ? 'Months' : 'Weeks'}
          className="flex flex-wrap items-center gap-3"
        >
          <div className="flex items-center">
            <Step href={hasPrev ? link(prev) : null} label={`Previous ${unit}`} side="prev" />
            <Button
              asChild={!showsToday}
              variant="outline"
              className="-ml-px rounded-none"
              disabled={showsToday}
            >
              {showsToday ? <span>Today</span> : <Link href={link(today)}>Today</Link>}
            </Button>
            <Step href={next <= latest ? link(next) : null} label={`Next ${unit}`} side="next" />
          </div>
          <h2 className="text-base font-semibold" data-testid="calendar-title">
            {view === 'month' ? formatMonth(month) : formatWeek(weekStart(date))}
          </h2>
        </nav>
      }
      filters={
        <CalendarFilters
          base={base}
          params={place(date)}
          services={serviceList}
          serviceId={serviceId}
          status={status}
        />
      }
    >
      {bookings.state === 'ok' && bookings.truncated && (
        <Notice tone="info">
          Showing the first {BOOKINGS_LIST_MAX} bookings of these weeks. The list shows them all.
        </Notice>
      )}
    </BookingsCalendar>
  );
}

/** Previous or next month or week: an arrow button, greyed out where the page ends. */
function Step({
  href,
  label,
  side,
}: {
  href: string | null;
  label: string;
  side: 'prev' | 'next';
}) {
  const Icon = side === 'prev' ? ChevronLeft : ChevronRight;
  const className = side === 'prev' ? 'rounded-r-none' : '-ml-px rounded-l-none';
  return href === null ? (
    <Button variant="outline" size="icon" className={className} disabled aria-label={label}>
      <Icon aria-hidden="true" />
    </Button>
  ) : (
    <Button asChild variant="outline" size="icon" className={className}>
      <Link href={href} aria-label={label}>
        <Icon aria-hidden="true" />
      </Link>
    </Button>
  );
}
