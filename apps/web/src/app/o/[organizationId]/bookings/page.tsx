import { localDateSchema, organizationIdSchema, SCHEDULE_AHEAD_MAX_DAYS } from '@agova/validation';
import { Plus } from 'lucide-react';
import { headers } from 'next/headers';
import type { ReactNode } from 'react';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { Notice } from '@/components/notice';
import { OrganizationHeader } from '@/components/organization-header';
import { Button } from '@/components/ui/button';
import { monthOf, parseMonth } from '@/lib/calendar';
import { addDays, todayIn } from '@/lib/departures';
import { getOrganization } from '@/lib/organizations';
import { getServerEnv } from '../../../../env';
import { DayView } from './day-view';
import { MonthView } from './month-view';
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
 * Bookings (ADR-0004): the day's manifest, or a month calendar with each booking as an event
 * (owner decisions, 2026-12-07). `?view=month&month=YYYY-MM[&cancelled=1]` or `?date=YYYY-MM-DD`.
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
  const header = <OrganizationHeader organization={current.organization} />;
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

  if (single(query['view']) === 'month') {
    const asked = parseMonth(single(query['month']));
    const month =
      asked !== null && asked >= monthOf(earliest) && asked <= monthOf(latest)
        ? asked
        : monthOf(today);
    const dayHref = `${base}?${new URLSearchParams({
      date: monthOf(today) === month ? today : `${month}-01`,
    })}`;
    return (
      <main className="mx-auto grid w-full max-w-5xl gap-6 px-4 py-10 sm:px-6">
        {header}
        {requests}
        <Toolbar base={base} date={month === monthOf(today) ? today : `${month}-01`}>
          <ViewToggle
            current="month"
            dayHref={dayHref}
            monthHref={`${base}?view=month&month=${month}`}
          />
        </Toolbar>
        <MonthView {...shared} month={month} showCancelled={single(query['cancelled']) === '1'} />
      </main>
    );
  }

  const dateParam = localDateSchema.safeParse(single(query['date']));
  const date =
    dateParam.success && dateParam.data >= earliest && dateParam.data <= latest
      ? dateParam.data
      : today;
  return (
    <main className="mx-auto grid w-full max-w-3xl gap-6 px-4 py-10 sm:px-6">
      {header}
      {requests}
      <Toolbar base={base} date={date}>
        <ViewToggle
          current="day"
          dayHref={`${base}?${new URLSearchParams({ date })}`}
          monthHref={`${base}?${new URLSearchParams({ view: 'month', month: monthOf(date) })}`}
        />
      </Toolbar>
      <DayView {...shared} date={date} />
    </main>
  );
}

/** The view toggle and "New booking", above either view. */
function Toolbar({ base, date, children }: { base: string; date: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      {children}
      <Button asChild>
        <Link href={`${base}/new?${new URLSearchParams({ date })}`}>
          <Plus aria-hidden /> New booking
        </Link>
      </Button>
    </div>
  );
}
