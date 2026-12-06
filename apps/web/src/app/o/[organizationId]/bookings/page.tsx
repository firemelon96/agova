import {
  BOOKINGS_LIST_MAX,
  localDateSchema,
  organizationIdSchema,
  SCHEDULE_AHEAD_MAX_DAYS,
  type Booking,
  type Departure,
} from '@agova/validation';
import { Plus } from 'lucide-react';
import { headers } from 'next/headers';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { Notice } from '@/components/notice';
import { OrganizationHeader } from '@/components/organization-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  bookingStatusLabel,
  getBookings,
  partyLabel,
  paymentLabel,
  sourceLabel,
} from '@/lib/bookings';
import { addDays, formatLocalDate, getDepartures, todayIn } from '@/lib/departures';
import { getOrganization, getOrganizations } from '@/lib/organizations';
import { formatMoney } from '@/lib/services';
import { getServerEnv } from '../../../../env';

export const metadata = { title: 'Bookings · AGOVA' };

const DATE_PAST_MAX_DAYS = 3650;

interface BookingsPageProps {
  params: Promise<{ organizationId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function single(value: string | string[] | undefined): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/** Whether staff can still add a booking to the departure (the API decides). */
function bookable(d: Departure, now: string): boolean {
  return d.status === 'SCHEDULED' && d.startsAt > now && !d.isPrivate && d.seatsLeft > 0;
}

/**
 * The day's manifest (ADR-0004): each departure of the date with its bookings, guests, party,
 * where they came from and what they still owe.
 */
export default async function BookingsPage({ params, searchParams }: BookingsPageProps) {
  const cookieHeader = (await headers()).get('cookie');
  const apiBaseUrl = getServerEnv().API_INTERNAL_URL;
  const { organizationId } = await params;
  if (!organizationIdSchema.safeParse(organizationId).success) notFound();
  const [current, all] = await Promise.all([
    getOrganization(apiBaseUrl, cookieHeader, organizationId),
    getOrganizations(apiBaseUrl, cookieHeader),
  ]);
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

  const today = todayIn(current.organization.timezone);
  const dateParam = localDateSchema.safeParse(single((await searchParams)['date']));
  const date =
    dateParam.success &&
    dateParam.data >= addDays(today, -DATE_PAST_MAX_DAYS) &&
    dateParam.data <= addDays(today, SCHEDULE_AHEAD_MAX_DAYS)
      ? dateParam.data
      : today;

  const [departures, bookings] = await Promise.all([
    getDepartures(apiBaseUrl, cookieHeader, organizationId, { from: date, to: date }),
    getBookings(apiBaseUrl, cookieHeader, organizationId, { from: date, to: date }),
  ]);
  if (departures.state === 'signed-out' || bookings.state === 'signed-out') redirect('/sign-in');

  const base = `/o/${current.organization.id}/bookings`;
  const dayLink = (d: string) => `${base}?${new URLSearchParams({ date: d })}`;
  const now = new Date().toISOString();
  const failed = departures.state !== 'ok' || bookings.state !== 'ok';
  const byDeparture = new Map<string, Booking[]>();
  if (bookings.state === 'ok') {
    for (const b of bookings.bookings) {
      byDeparture.set(b.departure.id, [...(byDeparture.get(b.departure.id) ?? []), b]);
    }
  }

  return (
    <main className="mx-auto grid w-full max-w-3xl gap-6 px-4 py-10 sm:px-6">
      {header}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <form method="get" action={base} className="flex items-end gap-2">
          <div className="grid gap-2">
            <Label htmlFor="date">Date</Label>
            <Input id="date" name="date" type="date" defaultValue={date} required />
          </div>
          <Button type="submit" variant="outline">
            Show
          </Button>
        </form>
        <Button asChild>
          <Link href={`${base}/new?${new URLSearchParams({ date })}`}>
            <Plus aria-hidden /> New booking
          </Link>
        </Button>
      </div>
      <nav aria-label="Days" className="flex flex-wrap items-center justify-between gap-2">
        <Button asChild variant="ghost" size="sm">
          <Link href={dayLink(addDays(date, -1))}>← Previous day</Link>
        </Button>
        <h2 className="text-base font-semibold">{formatLocalDate(date)}</h2>
        <div className="flex gap-1">
          {date !== today && (
            <Button asChild variant="ghost" size="sm">
              <Link href={dayLink(today)}>Today</Link>
            </Button>
          )}
          <Button asChild variant="ghost" size="sm">
            <Link href={dayLink(addDays(date, 1))}>Next day →</Link>
          </Button>
        </div>
      </nav>
      {failed ? (
        <Notice tone="error">
          We could not load this day&apos;s bookings right now. Please try again shortly.
        </Notice>
      ) : departures.departures.length === 0 ? (
        <Notice tone="info">No departures on this day.</Notice>
      ) : (
        <div className="grid gap-6">
          {bookings.truncated && (
            <Notice tone="info">Showing the first {BOOKINGS_LIST_MAX} bookings of this day.</Notice>
          )}
          {departures.departures.map((d) => {
            const list = byDeparture.get(d.id) ?? [];
            return (
              <section
                key={d.id}
                aria-labelledby={`departure-${d.id}`}
                data-testid="manifest-departure"
                className="grid gap-3 rounded-lg border p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 id={`departure-${d.id}`} className="font-semibold break-words">
                    <span className="font-mono tabular-nums">{d.localTime}</span> {d.serviceName}
                  </h3>
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    {d.status === 'CANCELLED' ? (
                      <Badge variant="danger">Cancelled</Badge>
                    ) : d.isPrivate ? (
                      <Badge variant="info">Private</Badge>
                    ) : (
                      <span className="text-muted-foreground tabular-nums">
                        {d.seatsTaken} of {d.capacity} seats taken
                      </span>
                    )}
                    {bookable(d, now) && (
                      <Button asChild variant="outline" size="sm">
                        <Link
                          href={`${base}/new?${new URLSearchParams({ date, departureId: d.id })}`}
                          aria-label={`New booking on ${d.serviceName} at ${d.localTime}`}
                        >
                          Book
                        </Link>
                      </Button>
                    )}
                  </div>
                </div>
                {list.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No bookings yet.</p>
                ) : (
                  <ul className="grid divide-y">
                    {list.map((b) => {
                      const money = paymentLabel(b.payment);
                      return (
                        <li key={b.id} data-testid="manifest-booking">
                          <Link
                            href={`${base}/${b.id}`}
                            className="grid gap-1 rounded-md py-2 hover:bg-accent/40 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none sm:grid-cols-[1fr_auto] sm:items-center sm:px-2"
                          >
                            <span className="min-w-0 break-words">
                              <span className="font-medium">{b.guest.name}</span>{' '}
                              <span className="font-mono text-xs text-muted-foreground">
                                {b.reference}
                              </span>
                              <span className="block text-sm text-muted-foreground">
                                {partyLabel(b)}
                                {b.isPrivate ? ' · private' : ''} · {sourceLabel(b.source)}
                                {b.sourceNote ? ` (${b.sourceNote})` : ''}
                              </span>
                            </span>
                            <span className="flex flex-wrap items-center gap-2 text-sm">
                              {b.status !== 'CONFIRMED' && (
                                <Badge variant={b.status === 'CANCELLED' ? 'danger' : 'secondary'}>
                                  {bookingStatusLabel(b.status)}
                                </Badge>
                              )}
                              <Badge variant={money.tone}>{money.label}</Badge>
                              {b.payment.balanceAmount > 0 && (
                                <span className="tabular-nums">
                                  {formatMoney(b.payment.balanceAmount, b.currency)} due
                                </span>
                              )}
                            </span>
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            );
          })}
        </div>
      )}
    </main>
  );
}
