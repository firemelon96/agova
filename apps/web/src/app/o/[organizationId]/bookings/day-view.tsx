import { BOOKINGS_LIST_MAX, departureKey, type Booking } from '@agova/validation';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Notice } from '@/components/notice';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  bookingStatusLabel,
  departureOpenForBooking,
  getBookings,
  partyLabel,
  paymentLabel,
  sourceLabel,
} from '@/lib/bookings';
import { addDays, formatLocalDate, getDepartures, isCreated } from '@/lib/departures';
import { formatMoney } from '@/lib/services';

/**
 * The day's manifest (ADR-0004): each departure of the date with its bookings, guests, party,
 * where they came from and what they still owe.
 */
export async function DayView({
  apiBaseUrl,
  cookieHeader,
  organization,
  date,
  today,
}: {
  apiBaseUrl: string;
  cookieHeader: string | null;
  organization: { id: string };
  date: string;
  today: string;
}) {
  const [departures, bookings] = await Promise.all([
    getDepartures(apiBaseUrl, cookieHeader, organization.id, { from: date, to: date }),
    getBookings(apiBaseUrl, cookieHeader, organization.id, { from: date, to: date }),
  ]);
  if (departures.state === 'signed-out' || bookings.state === 'signed-out') redirect('/sign-in');

  const base = `/o/${organization.id}/bookings`;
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
    <>
      <form method="get" action={base} className="flex items-end gap-2">
        <div className="grid gap-2">
          <Label htmlFor="date">Date</Label>
          <Input id="date" name="date" type="date" defaultValue={date} required />
        </div>
        <Button type="submit" variant="outline">
          Show
        </Button>
      </form>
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
      ) : departures.departures.filter(isCreated).length === 0 ? (
        <Notice tone="info">No departures on this day.</Notice>
      ) : (
        <div className="grid gap-6">
          {bookings.truncated && (
            <Notice tone="info">Showing the first {BOOKINGS_LIST_MAX} bookings of this day.</Notice>
          )}
          {/* Open dates without a departure have no bookings yet (ADR-0015). */}
          {departures.departures.filter(isCreated).map((d) => {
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
                    <span className="font-mono tabular-nums">{d.localTime}</span>{' '}
                    {d.periodName !== null && (
                      <span className="text-muted-foreground">{d.periodName} · </span>
                    )}
                    {d.serviceName}
                  </h3>
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    {d.status === 'CANCELLED' ? (
                      <Badge variant="danger">Cancelled</Badge>
                    ) : d.isPrivate ? (
                      <Badge variant="info">Private</Badge>
                    ) : d.closedByPackage ? (
                      <Badge variant="info">Closed: private package</Badge>
                    ) : (
                      <span className="text-muted-foreground tabular-nums">
                        {d.seatsTaken} of {d.capacity} seats taken
                      </span>
                    )}
                    {departureOpenForBooking(d, now) && (
                      <Button asChild variant="outline" size="sm">
                        <Link
                          href={`${base}/new?${new URLSearchParams({ date, service: d.serviceId, departure: departureKey(d) })}`}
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
    </>
  );
}
