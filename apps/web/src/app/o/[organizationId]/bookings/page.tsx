import {
  BOOKING_SEARCH_MAX_LENGTH,
  daysInRange,
  DEPARTURE_RANGE_MAX_DAYS,
  localDateSchema,
  organizationIdSchema,
  SCHEDULE_AHEAD_MAX_DAYS,
} from '@agova/validation';
import { headers } from 'next/headers';
import type { ComponentProps, ReactNode } from 'react';
import { notFound, redirect } from 'next/navigation';
import { Notice } from '@/components/notice';
import { PageHeader } from '@/components/page-header';
import { addMonths, monthOf, parseMonth, statusFilterFrom, weekStart } from '@/lib/calendar';
import { addDays, todayIn } from '@/lib/departures';
import { getOrganization } from '@/lib/organizations';
import { getServerEnv } from '../../../../env';
import { CalendarView } from './calendar-view';
import { ListView } from './list-view';
import { NewBookingButton } from './new-booking-button';
import { ViewToggle } from './view-toggle';
import { WaitingRequests } from './waiting-requests';

export const metadata = { title: 'Bookings · Kumpas' };

const DATE_PAST_MAX_DAYS = 3650;
/** Days the list shows when no range is chosen, starting today. */
const LIST_DEFAULT_DAYS = 30;

interface BookingsPageProps {
  params: Promise<{ organizationId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function single(value: string | string[] | undefined): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/**
 * Bookings (ADR-0004): a month or week calendar with each booking as an event (owner decisions,
 * 2026-12-07 and 2026-12-09), or a list a page at a time. The month is the default; there is no
 * day view (owner decision, 2026-12-12). `?view=month&month=YYYY-MM`, `?view=week&date=YYYY-MM-DD`
 * or `?view=list&from=&to=[&q=][&page=]`, each with `[&service=][&status=]`. An older `?date=`
 * alone opens that date's month.
 */
export default async function BookingsPage({ params, searchParams }: BookingsPageProps) {
  const cookieHeader = (await headers()).get('cookie');
  const apiBaseUrl = getServerEnv().API_INTERNAL_URL;
  const { organizationId } = await params;
  if (!organizationIdSchema.safeParse(organizationId).success) notFound();
  const [current] = await Promise.all([getOrganization(apiBaseUrl, cookieHeader, organizationId)]);
  if (current.state === 'signed-out') redirect('/sign-in');
  if (current.state === 'not-found') notFound();
  if (current.state === 'unavailable') {
    return (
      <main className="mx-auto grid w-full max-w-3xl gap-6 px-4 py-10 sm:px-6">
        <h1 className="text-2xl font-semibold tracking-tight">Bookings</h1>
        <Notice tone="error">
          We could not load this organization right now. Please try again shortly.
        </Notice>
      </main>
    );
  }
  const header = (
    <PageHeader
      title="Bookings"
      description="Bookings by month, by week or as a list, and guests' requests waiting for your answer."
    />
  );
  if (!current.permissions.includes('bookings:manage')) {
    return (
      <main className="mx-auto grid w-full max-w-3xl gap-6 px-4 py-10 sm:px-6">
        {header}
        <Notice tone="info">Your role does not include bookings.</Notice>
      </main>
    );
  }

  const query = await searchParams;
  const today = todayIn(current.organization.timezone);
  const earliest = addDays(today, -DATE_PAST_MAX_DAYS);
  const latest = addDays(today, SCHEDULE_AHEAD_MAX_DAYS);
  const base = `/o/${current.organization.id}/bookings`;
  const shared = { apiBaseUrl, cookieHeader, organization: current.organization, today };
  const requests = (
    <WaitingRequests
      apiBaseUrl={apiBaseUrl}
      cookieHeader={cookieHeader}
      organization={current.organization}
    />
  );

  const inRange = (d: string) => d >= earliest && d <= latest;
  const dateParam = localDateSchema.safeParse(single(query['date']));
  const date = dateParam.success && inRange(dateParam.data) ? dateParam.data : today;
  const asked = single(query['view']);
  const view = asked === 'week' || asked === 'list' ? asked : 'month';
  // The filters go with the view between month, week and list.
  const status = statusFilterFrom(single(query['status']), single(query['cancelled']));
  const service = single(query['service']);
  const filters = {
    ...(service ? { service } : {}),
    ...(status !== 'active' ? { status } : {}),
  };
  const hrefs = (focus: string, list: { from: string; to: string }) => ({
    monthHref: `${base}?${new URLSearchParams({ view: 'month', month: monthOf(focus), ...filters })}`,
    weekHref: `${base}?${new URLSearchParams({ view: 'week', date: focus, ...filters })}`,
    listHref: `${base}?${new URLSearchParams({ view: 'list', ...list, ...filters })}`,
  });
  const newBooking = {
    organizationId: current.organization.id,
    currency: current.organization.currency,
    today,
    latest,
  };

  if (view === 'list') {
    const fromParam = localDateSchema.safeParse(single(query['from']));
    const from = fromParam.success && inRange(fromParam.data) ? fromParam.data : today;
    const toParam = localDateSchema.safeParse(single(query['to']));
    const days = toParam.success ? daysInRange(from, toParam.data) : 0;
    const to =
      toParam.success && days >= 1 && days <= DEPARTURE_RANGE_MAX_DAYS
        ? toParam.data
        : addDays(from, LIST_DEFAULT_DAYS - 1);
    const q = (single(query['q']) ?? '').trim().slice(0, BOOKING_SEARCH_MAX_LENGTH);
    const pageParam = Number(single(query['page']));
    const page = Number.isInteger(pageParam) && pageParam >= 1 ? pageParam : 1;
    const focus = from <= today && today <= to ? today : from;
    return (
      <main className="mx-auto grid w-full max-w-5xl gap-6 px-4 py-10 sm:px-6">
        {header}
        {requests}
        <ListView
          {...shared}
          earliest={earliest}
          latest={latest}
          from={from}
          to={to}
          serviceParam={service}
          status={status}
          q={q}
          page={page}
          toolbar={
            <Toolbar {...newBooking} date={focus}>
              <ViewToggle current="list" {...hrefs(focus, { from, to })} />
            </Toolbar>
          }
        />
      </main>
    );
  }

  const month = (() => {
    const m = parseMonth(single(query['month']));
    return m !== null && m >= monthOf(earliest) && m <= monthOf(latest) ? m : monthOf(date);
  })();
  // The day the other views open on: today when it is in the range shown.
  const focus =
    view === 'week'
      ? weekStart(date) === weekStart(today)
        ? today
        : date
      : monthOf(today) === month
        ? today
        : `${month}-01`;
  const list =
    view === 'week'
      ? { from: weekStart(date), to: addDays(weekStart(date), 6) }
      : { from: `${month}-01`, to: addDays(`${addMonths(month, 1)}-01`, -1) };
  return (
    <main className="mx-auto grid w-full max-w-5xl gap-6 px-4 py-10 sm:px-6">
      {header}
      {requests}
      <CalendarView
        {...shared}
        view={view}
        date={view === 'month' ? `${month}-01` : date}
        earliest={earliest}
        latest={latest}
        serviceParam={service}
        status={status}
        toolbar={<ViewToggle current={view} {...hrefs(focus, list)} />}
      />
    </main>
  );
}

/** The view toggle and "New booking", above the list. */
function Toolbar({
  children,
  ...props
}: ComponentProps<typeof NewBookingButton> & { children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      {children}
      <NewBookingButton {...props} />
    </div>
  );
}
