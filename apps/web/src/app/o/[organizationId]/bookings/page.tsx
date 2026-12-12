import { localDateSchema, organizationIdSchema, SCHEDULE_AHEAD_MAX_DAYS } from '@agova/validation';
import { headers } from 'next/headers';
import type { ComponentProps, ReactNode } from 'react';
import { notFound, redirect } from 'next/navigation';
import { Notice } from '@/components/notice';
import { PageHeader } from '@/components/page-header';
import { monthOf, parseMonth, statusFilterFrom, weekStart } from '@/lib/calendar';
import { addDays, todayIn } from '@/lib/departures';
import { getOrganization } from '@/lib/organizations';
import { getServerEnv } from '../../../../env';
import { DayView } from './day-view';
import { NewBookingButton } from './new-booking-button';
import { CalendarView } from './calendar-view';
import { ViewToggle } from './view-toggle';
import { WaitingRequests } from './waiting-requests';

export const metadata = { title: 'Bookings · Kumpas' };

const DATE_PAST_MAX_DAYS = 3650;

interface BookingsPageProps {
  params: Promise<{ organizationId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function single(value: string | string[] | undefined): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/**
 * Bookings (ADR-0004): the day's manifest, or a week or month calendar with each booking as an
 * event (owner decisions, 2026-12-07 and 2026-12-09). `?date=YYYY-MM-DD`,
 * `?view=week&date=YYYY-MM-DD[&cancelled=1]` or `?view=month&month=YYYY-MM[&cancelled=1]`.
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
      description="Bookings by day, week or month, and guests' requests waiting for your answer."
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

  const dateParam = localDateSchema.safeParse(single(query['date']));
  const date =
    dateParam.success && dateParam.data >= earliest && dateParam.data <= latest
      ? dateParam.data
      : today;
  const view = single(query['view']);
  // The calendar's filters go with it between month and week; the day view has none.
  const status = statusFilterFrom(single(query['status']), single(query['cancelled']));
  const service = single(query['service']);
  const filters = {
    ...(service ? { service } : {}),
    ...(status !== 'active' ? { status } : {}),
  };
  const hrefs = (focus: string) => ({
    dayHref: `${base}?${new URLSearchParams({ date: focus })}`,
    weekHref: `${base}?${new URLSearchParams({ view: 'week', date: focus, ...filters })}`,
    monthHref: `${base}?${new URLSearchParams({ view: 'month', month: monthOf(focus), ...filters })}`,
  });

  if (view === 'month' || view === 'week') {
    const asked = parseMonth(single(query['month']));
    const month =
      asked !== null && asked >= monthOf(earliest) && asked <= monthOf(latest)
        ? asked
        : monthOf(today);
    // The day the other views open on: today when it is in the range shown.
    const focus =
      view === 'week'
        ? weekStart(date) === weekStart(today)
          ? today
          : date
        : monthOf(today) === month
          ? today
          : `${month}-01`;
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
          toolbar={<ViewToggle current={view} {...hrefs(focus)} />}
        />
      </main>
    );
  }

  return (
    <main className="mx-auto grid w-full max-w-3xl gap-6 px-4 py-10 sm:px-6">
      {header}
      {requests}
      <Toolbar
        organizationId={current.organization.id}
        currency={current.organization.currency}
        today={today}
        latest={latest}
        date={date}
      >
        <ViewToggle current="day" {...hrefs(date)} />
      </Toolbar>
      <DayView {...shared} date={date} />
    </main>
  );
}

/** The view toggle and "New booking", above the day view. */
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
