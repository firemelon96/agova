import { localDateSchema, organizationIdSchema, SCHEDULE_AHEAD_MAX_DAYS } from '@agova/validation';
import { headers } from 'next/headers';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { Notice } from '@/components/notice';
import { PageHeader } from '@/components/page-header';
import { Button } from '@/components/ui/button';
import { addDays, todayIn } from '@/lib/departures';
import { getOrganization } from '@/lib/organizations';
import { getServerEnv } from '../../../../../env';
import { NewBookingPageFlow } from './new-booking-page-flow';

export const metadata = { title: 'New booking · Kumpas' };

interface NewBookingPageProps {
  params: Promise<{ organizationId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function single(value: string | string[] | undefined): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/** A staff booking (ADR-0004) in steps, on its own page; `?date=` starts the date step there. */
export default async function NewBookingPage({ params, searchParams }: NewBookingPageProps) {
  const cookieHeader = (await headers()).get('cookie');
  const apiBaseUrl = getServerEnv().API_INTERNAL_URL;
  const { organizationId } = await params;
  if (!organizationIdSchema.safeParse(organizationId).success) notFound();
  const current = await getOrganization(apiBaseUrl, cookieHeader, organizationId);
  if (current.state === 'signed-out') redirect('/sign-in');
  if (current.state === 'not-found') notFound();
  if (current.state === 'unavailable') {
    return (
      <main className="mx-auto grid w-full max-w-3xl gap-6 px-4 py-10 sm:px-6">
        <h1 className="text-2xl font-semibold tracking-tight">New booking</h1>
        <Notice tone="error">
          We could not load this organization right now. Please try again shortly.
        </Notice>
      </main>
    );
  }
  const header = (
    <PageHeader
      title="New booking"
      description="Record a booking taken by phone, message or in person. Online bookings come in by themselves."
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
  const latest = addDays(today, SCHEDULE_AHEAD_MAX_DAYS);
  const dateParam = localDateSchema.safeParse(single(query['date']));
  const date =
    dateParam.success && dateParam.data >= today && dateParam.data <= latest
      ? dateParam.data
      : today;
  // From the day view's Book: the flow opens on the date step with this departure picked.
  const service = single(query['service']);
  const departure = single(query['departure']);
  const picked = service && departure ? { serviceId: service, departure } : undefined;

  return (
    <main className="mx-auto grid w-full max-w-2xl gap-6 px-4 py-10 sm:px-6">
      {header}
      <div className="rounded-xl border p-4 sm:p-6">
        <NewBookingPageFlow
          organizationId={current.organization.id}
          currency={current.organization.currency}
          today={today}
          latest={latest}
          date={date}
          picked={picked}
        />
      </div>
      <div>
        <Button asChild variant="ghost" size="sm">
          <Link
            href={`/o/${current.organization.id}/bookings?${new URLSearchParams({ view: 'list', from: date, to: date })}`}
          >
            ← Back to bookings
          </Link>
        </Button>
      </div>
    </main>
  );
}
