import {
  BOOKINGS_LIST_MAX,
  DEPARTURES_LIST_MAX,
  type Service,
  type ServiceKind,
} from '@agova/validation';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { Notice } from '@/components/notice';
import { TypeTabs } from '@/components/type-tabs';
import { Button } from '@/components/ui/button';
import {
  getBookings,
  getRentalDays,
  getStayNights,
  onDeparture,
  type RentalDaysResult,
  type StayNightsResult,
} from '@/lib/bookings';
import {
  addMonths,
  formatMonth,
  formatWeek,
  localNow,
  monthGrid,
  monthOf,
  type StatusFilter,
  weekStart,
} from '@/lib/calendar';
import { addDays, getDepartures } from '@/lib/departures';
import { SERVICE_TYPES, serviceTypeOf } from '@/lib/service-types';
import { rentalBookingsOf } from '@/lib/rental-calendar';
import { getClosedDates } from '@/lib/services';
import { stayBookingsOf } from '@/lib/stay-calendar';
import { toSlots, weekGroups, type ClosedByService } from '@/lib/calendar-by-type';
import { CalendarFilters } from './calendar-filters';
import { TypeCalendar } from './type-calendar';

/**
 * The bookings month or week calendar, by type (owner decisions, 2026-12-22). The page's URL picks
 * the range (`?view=month&month=YYYY-MM` or `?view=week&date=YYYY-MM-DD`, with `&type=` and
 * `&service=<id>`). Departures and bookings are read here, on the server, and grouped into slots
 * that TypeCalendar draws: one row a service in the week, a summary a type in the month, and a day
 * panel with each departure's guests. There is no status filter here; the List keeps it.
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
  services,
  kinds,
  kind,
  serviceParam,
  status,
  heading,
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
  /** The organization's services. */
  services: readonly Service[];
  /** The types the business has; tabs only with more than one. */
  kinds: readonly ServiceKind[];
  /** The type tab open; null on All. */
  kind: ServiceKind | null;
  /** `?service=` as asked; used only when it names one of the tab's services. */
  serviceParam: string | undefined;
  status: StatusFilter;
  heading: { title: string; description: string };
  toolbar: ReactNode;
}) {
  const range =
    view === 'month'
      ? { from: monthGrid(monthOf(date))[0]!, to: monthGrid(monthOf(date)).at(-1)! }
      : { from: weekStart(date), to: addDays(weekStart(date), 6) };
  const all = services.filter((s) => kind === null || s.kind === kind);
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
  // Transfers have no closed dates (ADR-0020).
  const closedFor = all.filter(
    (s) => s.kind === 'TOUR' && (serviceId ? s.id === serviceId : s.status !== 'ARCHIVED'),
  );
  const from = addDays(range.from, 1 - longest);
  // Rentals' items day by day (ADR-0021 task 8): on All and on the Rentals tab, for the rental
  // filtered or every rental not archived.
  const rentalsShown = all.some(
    (s) => s.kind === 'RENTAL' && (serviceId ? s.id === serviceId : s.status !== 'ARCHIVED'),
  );
  // The accommodation's nights (ADR-0022), on All and on its own tab in the same way.
  const staysShown = all.some(
    (s) => s.kind === 'ACCOMMODATION' && (serviceId ? s.id === serviceId : s.status !== 'ARCHIVED'),
  );
  // A guest checking out on the first day shown stayed the night before it.
  const bookingsFrom = staysShown && longest === 1 ? addDays(range.from, -1) : from;
  const [bookings, closed, departures, rentalDays, stayNights] = await Promise.all([
    getBookings(apiBaseUrl, cookieHeader, organization.id, {
      from: bookingsFrom,
      to: range.to,
      ...(kind ? { kind } : {}),
      ...(serviceId ? { serviceId } : {}),
    }),
    Promise.all(
      closedFor.map(async (s) => {
        const r = await getClosedDates(apiBaseUrl, cookieHeader, organization.id, s.id, range);
        return {
          serviceId: s.id,
          kind: s.kind,
          closedDates: r.state === 'ok' ? r.closedDates : [],
        };
      }),
    ),
    // Seats of the departures, for the booking preview; left out if they cannot be read.
    getDepartures(apiBaseUrl, cookieHeader, organization.id, {
      from,
      to: range.to,
      ...(serviceId ? { serviceId } : {}),
    }),
    rentalsShown
      ? getRentalDays(apiBaseUrl, cookieHeader, organization.id, {
          ...range,
          ...(serviceId ? { serviceId } : {}),
        })
      : Promise.resolve<RentalDaysResult>({ state: 'ok', rentals: [] }),
    staysShown
      ? getStayNights(apiBaseUrl, cookieHeader, organization.id, {
          ...range,
          ...(serviceId ? { serviceId } : {}),
        })
      : Promise.resolve<StayNightsResult>({ state: 'ok', rooms: [] }),
  ]);
  if (
    bookings.state === 'signed-out' ||
    departures.state === 'signed-out' ||
    rentalDays.state === 'signed-out' ||
    stayNights.state === 'signed-out'
  ) {
    redirect('/sign-in');
  }
  // What runs, by type (owner decisions, 2026-12-22): departures of the tab's type and service,
  // with the bookings that hold their seats.
  const days =
    view === 'month'
      ? monthGrid(monthOf(date))
      : Array.from({ length: 7 }, (_, i) => addDays(weekStart(date), i));
  const loaded = bookings.state === 'ok' && departures.state === 'ok';
  const departureBookings = bookings.state === 'ok' ? bookings.bookings.filter(onDeparture) : [];
  const rentalBookings = bookings.state === 'ok' ? rentalBookingsOf(bookings.bookings) : [];
  const stayBookings = bookings.state === 'ok' ? stayBookingsOf(bookings.bookings) : [];
  const slots = loaded
    ? toSlots(
        departures.departures.filter(
          // A package that set off before the first day still shows on its days in the range.
          (d) =>
            (kind === null || d.serviceKind === kind) &&
            addDays(d.localDate, (packageDays[d.serviceId] ?? 1) - 1) >= range.from,
        ),
        departureBookings,
        packageDays,
      )
    : [];
  const closedByService: ClosedByService = Object.fromEntries(
    closed.map((c) => [
      c.serviceId,
      Object.fromEntries(c.closedDates.map((d) => [d.date, d.note ?? ''])),
    ]),
  );
  const closedKinds: Record<string, ServiceKind[]> = {};
  for (const c of closed) {
    for (const d of c.closedDates) {
      const list = closedKinds[d.date] ?? [];
      if (!list.includes(c.kind)) list.push(c.kind);
      closedKinds[d.date] = list;
    }
  }
  const rows = all.filter((s) => serviceId === null || s.id === serviceId);
  const groups = view === 'week' ? weekGroups(rows, slots, days, closedByService) : [];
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
  const typeParam: Record<string, string> = kind ? { type: serviceTypeOf(kind).slug } : {};
  const link = (d: string, filters = true) =>
    `${base}?${new URLSearchParams({
      ...place(d),
      ...typeParam,
      ...(filters && serviceId ? { service: serviceId } : {}),
      ...(filters && status !== 'active' ? { status } : {}),
    })}`;
  // A tab keeps the month or week and the status, and drops the service, which is of one type.
  const tabHref = (k: ServiceKind | null) =>
    `${base}?${new URLSearchParams({
      ...place(date),
      ...(k ? { type: serviceTypeOf(k).slug } : {}),
      ...(status !== 'active' ? { status } : {}),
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
    <TypeCalendar
      key={`${view}-${days[0]}`}
      organizationId={organization.id}
      currency={organization.currency}
      view={view}
      days={days}
      month={view === 'month' ? month : null}
      today={today}
      latest={latest}
      now={localNow(organization.timezone)}
      timezone={organization.timezone}
      slots={slots}
      groups={groups}
      closedKinds={closedKinds}
      bookings={loaded ? departureBookings : null}
      rentals={rentalDays.state === 'ok' ? rentalDays.rentals : []}
      rentalBookings={rentalBookings}
      rooms={stayNights.state === 'ok' ? stayNights.rooms : []}
      stayBookings={stayBookings}
      packageDays={packageDays}
      seats={seats}
      rangeLabel={view === 'month' ? formatMonth(month) : formatWeek(weekStart(date))}
      filtered={serviceId !== null}
      clearHref={link(date, false)}
      heading={heading}
      kinds={kinds}
      kind={kind}
      tabs={
        kinds.length > 1 ? (
          <TypeTabs
            label="Booking type"
            tabs={[
              { key: 'all', label: 'All', href: tabHref(null), current: kind === null },
              ...SERVICE_TYPES.filter((t) => kinds.includes(t.kind)).map((t) => ({
                key: t.slug,
                label: t.plural,
                href: tabHref(t.kind),
                current: kind === t.kind,
                kind: t.kind,
              })),
            ]}
          />
        ) : null
      }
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
          params={{ ...place(date), ...typeParam }}
          services={serviceList}
          serviceId={serviceId}
          status={status}
          statusMenu={false}
        />
      }
    >
      {bookings.state === 'ok' && bookings.truncated && (
        <Notice tone="info">
          Showing the first {BOOKINGS_LIST_MAX} bookings of these weeks. The list shows them all.
        </Notice>
      )}
      {rentalDays.state === 'unavailable' && (
        <Notice tone="error">
          We could not load which rental items are free right now. Please try again shortly.
        </Notice>
      )}
      {stayNights.state === 'unavailable' && (
        <Notice tone="error">
          We could not load which rooms are free right now. Please try again shortly.
        </Notice>
      )}
      {departures.state === 'ok' && departures.truncated && (
        <Notice tone="info">
          Showing the first {DEPARTURES_LIST_MAX} departures of these weeks. Pick a service to see
          the rest.
        </Notice>
      )}
    </TypeCalendar>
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
