import { bookingIdSchema, organizationIdSchema, REQUEST_PAY_MIN_MINUTES } from '@agova/validation';
import { headers } from 'next/headers';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { Notice } from '@/components/notice';
import { PageHeader } from '@/components/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  bookingStatusLabel,
  formatInstant,
  getBooking,
  partyLabel,
  paymentLabel,
  sourceLabel,
} from '@/lib/bookings';
import { departureTimeLabel, formatLocalDate } from '@/lib/departures';
import { getOrganization } from '@/lib/organizations';
import { tripEnd } from '@/lib/calendar';
import { formatMoney, getService } from '@/lib/services';
import { getServerEnv } from '../../../../../env';
import { BookingActions } from './booking-actions';
import { PaymentsPanel } from './payments-panel';
import { RequestActions } from './request-actions';

export const metadata = { title: 'Booking · Kumpas' };

interface BookingPageProps {
  params: Promise<{ organizationId: string; bookingId: string }>;
}

/** One booking: party, guest, price as sold, payments and what happened to it (ADR-0004). */
export default async function BookingPage({ params }: BookingPageProps) {
  const cookieHeader = (await headers()).get('cookie');
  const apiBaseUrl = getServerEnv().API_INTERNAL_URL;
  const { organizationId, bookingId } = await params;
  if (!organizationIdSchema.safeParse(organizationId).success) notFound();
  if (!bookingIdSchema.safeParse(bookingId).success) notFound();
  const [current, result] = await Promise.all([
    getOrganization(apiBaseUrl, cookieHeader, organizationId),
    getBooking(apiBaseUrl, cookieHeader, organizationId, bookingId),
  ]);
  if (current.state === 'signed-out' || result.state === 'signed-out') redirect('/sign-in');
  if (current.state === 'not-found') notFound();
  if (current.state === 'unavailable') {
    return (
      <main className="mx-auto grid w-full max-w-3xl gap-6 px-4 py-10 sm:px-6">
        <h1 className="text-2xl font-semibold tracking-tight">Booking</h1>
        <Notice tone="error">
          We could not load this organization right now. Please try again shortly.
        </Notice>
      </main>
    );
  }
  const header = (
    <PageHeader
      title="Booking"
      description="The guest, the trip, payments and changes for one booking."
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
  if (result.state === 'not-found') notFound();
  if (result.state !== 'ok') {
    return (
      <main className="mx-auto grid w-full max-w-3xl gap-6 px-4 py-10 sm:px-6">
        {header}
        <Notice tone="error">
          We could not load this booking right now. Please try again shortly.
        </Notice>
      </main>
    );
  }

  const b = result.booking;
  const { timezone } = current.organization;
  const base = `/o/${current.organization.id}/bookings`;
  const money = paymentLabel(b.payment);
  const canAdjust = current.permissions.includes('payments:adjust');
  const now = new Date().getTime();
  // A package's days (ADR-0014), to give its first and last day. If the tour cannot be read, the
  // booking shows its departure only.
  const service = await getService(apiBaseUrl, cookieHeader, organizationId, b.departure.serviceId);
  const tripDays =
    service.state === 'ok' && service.service.tourType === 'PACKAGE'
      ? (service.service.durationDays ?? 1)
      : 1;
  const started = Date.parse(b.departure.startsAt) <= now;
  // A guest's request still waiting for an answer (ADR-0004 decision 3).
  const awaitingAnswer =
    b.request !== null &&
    b.request.approvedAt === null &&
    b.status === 'PENDING' &&
    b.holdExpiresAt !== null &&
    Date.parse(b.holdExpiresAt) > now;

  return (
    <main className="mx-auto grid w-full max-w-3xl gap-6 px-4 py-10 sm:px-6">
      {header}
      <div>
        <Button asChild variant="ghost" size="sm">
          <Link href={`${base}?${new URLSearchParams({ date: b.departure.localDate })}`}>
            ← {formatLocalDate(b.departure.localDate)}
          </Link>
        </Button>
      </div>

      <section className="grid gap-4 rounded-lg border p-4" aria-labelledby="booking-heading">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="grid gap-1">
            <h2 id="booking-heading" className="text-xl font-semibold tracking-tight break-words">
              {b.guest.name}
            </h2>
            <p className="text-sm text-muted-foreground">
              Reference <span className="font-mono text-foreground">{b.reference}</span>
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Badge
              data-testid="booking-status"
              variant={
                b.status === 'CANCELLED'
                  ? 'danger'
                  : b.status === 'CONFIRMED'
                    ? 'success'
                    : b.status === 'PENDING'
                      ? 'warning'
                      : 'secondary'
              }
            >
              {awaitingAnswer ? 'Request' : bookingStatusLabel(b.status)}
            </Badge>
            <Badge data-testid="payment-status" variant={money.tone}>
              {money.label}
            </Badge>
          </div>
        </div>
        {b.status === 'PENDING' &&
          b.depositAmount !== null &&
          (b.request === null || b.request.approvedAt !== null) && (
            <p className="text-sm text-warning-text" data-testid="hold">
              Waiting for the guest&apos;s online deposit of{' '}
              {formatMoney(b.depositAmount, b.currency)}.
              {b.holdExpiresAt
                ? ` The seats are held until ${formatInstant(b.holdExpiresAt, timezone)}, then released if it is not paid.`
                : ''}
            </p>
          )}
        <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
          {tripDays > 1 ? (
            <>
              <div>
                <dt className="text-muted-foreground">Starts</dt>
                <dd className="break-words">
                  {b.departure.serviceName}, {formatLocalDate(b.departure.localDate)} at{' '}
                  {departureTimeLabel(b.departure)}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Ends</dt>
                <dd>
                  {formatLocalDate(tripEnd(b.departure.localDate, tripDays))} · {tripDays} days
                </dd>
              </div>
            </>
          ) : (
            <div>
              <dt className="text-muted-foreground">Departure</dt>
              <dd className="break-words">
                {b.departure.serviceName}, {formatLocalDate(b.departure.localDate)} at{' '}
                {departureTimeLabel(b.departure)}
              </dd>
            </div>
          )}
          <div>
            <dt className="text-muted-foreground">Party</dt>
            <dd>
              {partyLabel(b)}
              {b.isPrivate ? ` · private trip (${b.seatsHeld} seats)` : ''}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Phone</dt>
            <dd>
              <a
                href={`tel:${b.guest.phone.replace(/[^\d+]/g, '')}`}
                className="underline underline-offset-4"
              >
                {b.guest.phone}
              </a>
            </dd>
          </div>
          {b.guest.email && (
            <div>
              <dt className="text-muted-foreground">Email</dt>
              <dd className="break-all">{b.guest.email}</dd>
            </div>
          )}
          <div>
            <dt className="text-muted-foreground">Came from</dt>
            <dd className="break-words">
              {sourceLabel(b.source)}
              {b.sourceNote ? ` · ${b.sourceNote}` : ''}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Booked</dt>
            <dd>
              {formatInstant(b.createdAt, timezone)}
              {b.createdBy ? ` by ${b.createdBy.name}` : ''}
            </dd>
          </div>
          {b.request && (
            <div>
              <dt className="text-muted-foreground">Request</dt>
              <dd data-testid="request-answer">
                {b.request.approvedAt
                  ? `Approved ${formatInstant(b.request.approvedAt, timezone)}${b.request.approvedBy ? ` by ${b.request.approvedBy.name}` : ''}`
                  : awaitingAnswer
                    ? 'Waiting for your answer'
                    : 'Not approved'}
              </dd>
            </div>
          )}
          {b.notes && (
            <div className="sm:col-span-2">
              <dt className="text-muted-foreground">Notes</dt>
              <dd className="break-words whitespace-pre-line">{b.notes}</dd>
            </div>
          )}
        </dl>
      </section>

      <section className="grid gap-2 rounded-lg border p-4" aria-labelledby="price-heading">
        <h3 id="price-heading" className="font-semibold">
          Price
        </h3>
        <ul className="grid gap-1 text-sm">
          {b.price.lines.map((l, i) => (
            <li key={i} className="flex justify-between gap-3">
              <span>
                {l.label}
                {l.kind !== 'PRIVATE' ? ` × ${l.quantity}` : ''}
                {l.collection === 'INCLUDED' ? ' (included)' : ''}
                {l.collection === 'PAY_ON_DAY' ? ' (paid on the day)' : ''}
              </span>
              <span className="tabular-nums">{formatMoney(l.amount, b.currency)}</span>
            </li>
          ))}
        </ul>
        {b.price.overrideReason !== null && (
          <p className="flex justify-between gap-3 text-sm">
            <span className="break-words">Price charged instead ({b.price.overrideReason})</span>
            <span className="tabular-nums">{formatMoney(b.price.priceAmount, b.currency)}</span>
          </p>
        )}
        <p className="flex justify-between gap-3 border-t pt-2 font-semibold">
          <span>Total</span>
          <span className="tabular-nums">{formatMoney(b.price.totalAmount, b.currency)}</span>
        </p>
      </section>

      {awaitingAnswer && (
        <RequestActions
          organizationId={current.organization.id}
          booking={b}
          timezone={timezone}
          tooLateToPay={Date.parse(b.departure.startsAt) - now < REQUEST_PAY_MIN_MINUTES * 60_000}
        />
      )}

      <PaymentsPanel
        organizationId={current.organization.id}
        booking={b}
        timezone={timezone}
        canAdjust={canAdjust}
      />

      {/* A waiting request is declined rather than cancelled. */}
      {!awaitingAnswer && (
        <BookingActions organizationId={current.organization.id} booking={b} started={started} />
      )}

      <section className="grid gap-2" aria-labelledby="history-heading">
        <h3 id="history-heading" className="font-semibold">
          History
        </h3>
        <ol className="grid gap-1 text-sm text-muted-foreground">
          {b.history.map((h, i) => (
            <li key={i}>
              {formatInstant(h.at, timezone)}:{' '}
              {h.fromStatus === null ? 'Booked' : bookingStatusLabel(h.toStatus)}
              {h.changedBy ? ` by ${h.changedBy.name}` : ''}
              {h.reason ? ` (${h.reason})` : ''}
            </li>
          ))}
        </ol>
      </section>
    </main>
  );
}
