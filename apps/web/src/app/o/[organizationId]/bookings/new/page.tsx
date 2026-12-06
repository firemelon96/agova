import {
  departureIdSchema,
  localDateSchema,
  organizationIdSchema,
  SCHEDULE_AHEAD_MAX_DAYS,
} from '@agova/validation';
import { headers } from 'next/headers';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { Notice } from '@/components/notice';
import { OrganizationHeader } from '@/components/organization-header';
import { TextLink } from '@/components/text-link';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { addDays, formatLocalDate, getDepartures, todayIn } from '@/lib/departures';
import { getOrganization, getOrganizations } from '@/lib/organizations';
import { getServices } from '@/lib/services';
import { getServerEnv } from '../../../../../env';
import { NewBookingForm, type BookableDeparture } from './new-booking-form';

export const metadata = { title: 'New booking · AGOVA' };

interface NewBookingPageProps {
  params: Promise<{ organizationId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function single(value: string | string[] | undefined): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/** A staff booking (ADR-0004): pick a departure of the day, the party and the guest. */
export default async function NewBookingPage({ params, searchParams }: NewBookingPageProps) {
  const cookieHeader = (await headers()).get('cookie');
  const apiBaseUrl = getServerEnv().API_INTERNAL_URL;
  const { organizationId } = await params;
  if (!organizationIdSchema.safeParse(organizationId).success) notFound();
  const [current, all, services] = await Promise.all([
    getOrganization(apiBaseUrl, cookieHeader, organizationId),
    getOrganizations(apiBaseUrl, cookieHeader),
    getServices(apiBaseUrl, cookieHeader, organizationId),
  ]);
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
    <OrganizationHeader
      organization={current.organization}
      organizations={all.state === 'ok' ? all.organizations : []}
      permissions={current.permissions}
      current="bookings"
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
  const dateParam = localDateSchema.safeParse(single(query['date']));
  const date =
    dateParam.success &&
    dateParam.data >= today &&
    dateParam.data <= addDays(today, SCHEDULE_AHEAD_MAX_DAYS)
      ? dateParam.data
      : today;
  const departureParam = departureIdSchema.safeParse(single(query['departureId']));

  const departures = await getDepartures(apiBaseUrl, cookieHeader, organizationId, {
    from: date,
    to: date,
  });
  if (departures.state === 'signed-out') redirect('/sign-in');

  const base = `/o/${current.organization.id}/bookings`;
  const now = new Date().toISOString();
  const serviceById = new Map(
    services.state === 'ok' ? services.services.map((s) => [s.id, s]) : [],
  );
  // Departures staff can still book; the API decides again when saving.
  const bookable: BookableDeparture[] =
    departures.state === 'ok'
      ? departures.departures.flatMap((d) => {
          const service = serviceById.get(d.serviceId);
          if (
            !service ||
            service.status === 'ARCHIVED' ||
            d.status !== 'SCHEDULED' ||
            d.startsAt <= now ||
            d.isPrivate ||
            d.seatsLeft === 0
          ) {
            return [];
          }
          return [{ departure: d, service }];
        })
      : [];
  const preselected = bookable.some((b) => b.departure.id === departureParam.data)
    ? (departureParam.data ?? '')
    : bookable.length === 1
      ? (bookable[0]?.departure.id ?? '')
      : '';

  return (
    <main className="mx-auto grid w-full max-w-3xl gap-6 px-4 py-10 sm:px-6">
      {header}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="grid gap-1">
          <h2 className="text-xl font-semibold tracking-tight">New booking</h2>
          <p className="text-sm text-muted-foreground">{formatLocalDate(date)}</p>
        </div>
        <form method="get" action={`${base}/new`} className="flex items-end gap-2">
          <div className="grid gap-2">
            <Label htmlFor="date">Date</Label>
            <Input id="date" name="date" type="date" defaultValue={date} min={today} required />
          </div>
          <Button type="submit" variant="outline">
            Show
          </Button>
        </form>
      </div>
      {departures.state !== 'ok' || services.state !== 'ok' ? (
        <Notice tone="error">
          We could not load this day&apos;s departures right now. Please try again shortly.
        </Notice>
      ) : bookable.length === 0 ? (
        <Notice tone="info">
          No departures left to book on this day. Pick another date, or{' '}
          <TextLink href={`/o/${current.organization.id}/departures`}>see the departures</TextLink>.
        </Notice>
      ) : (
        <NewBookingForm
          organizationId={current.organization.id}
          currency={current.organization.currency}
          departures={bookable}
          departureId={preselected}
        />
      )}
      <div>
        <Button asChild variant="ghost" size="sm">
          <Link href={`${base}?${new URLSearchParams({ date })}`}>← Back to the day</Link>
        </Button>
      </div>
    </main>
  );
}
