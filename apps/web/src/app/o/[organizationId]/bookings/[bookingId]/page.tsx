import { bookingIdSchema, organizationIdSchema, REQUEST_PAY_MIN_MINUTES } from '@agova/validation';
import { headers } from 'next/headers';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { notFound, redirect } from 'next/navigation';
import { Notice } from '@/components/notice';
import { PageHeader } from '@/components/page-header';
import { Badge } from '@/components/ui/badge';
import {
  bookingStatusLabel,
  formatInstant,
  getBooking,
  onDeparture,
  partyLabel,
  paymentLabel,
  sourceLabel,
} from '@/lib/bookings';
import { departureTimeLabel, formatLocalDate, todayIn } from '@/lib/departures';
import { getOrganization } from '@/lib/organizations';
import { tripEnd } from '@/lib/calendar';
import { formatMoney, getService } from '@/lib/services';
import { getServerEnv } from '../../../../../env';
import { BookingHeaderActions, CancelBooking } from './booking-actions';
import { PaymentsPanel } from './payments-panel';
import { RentalBookingView } from './rental-booking-view';
import { StayBookingView } from './stay-booking-view';
import { RequestActions } from './request-actions';
import { PageMain } from '@/components/page-main';
import { ServiceTypeBadge } from '@/components/service-type-badge';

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
      <PageMain>
        <h1 className="text-2xl font-semibold tracking-tight">Booking</h1>
        <Notice tone="error">
          We could not load this organization right now. Please try again shortly.
        </Notice>
      </PageMain>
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
      <PageMain>
        {header}
        <Notice tone="info">Your role does not include bookings.</Notice>
      </PageMain>
    );
  }
  if (result.state === 'not-found') notFound();
  if (result.state !== 'ok') {
    return (
      <PageMain>
        {header}
        <Notice tone="error">
          We could not load this booking right now. Please try again shortly.
        </Notice>
      </PageMain>
    );
  }

  // A rental booking has its own page (ADR-0021 task 8).
  const rb = result.booking;
  if (rb.rental !== null) {
    const rental = await getService(apiBaseUrl, cookieHeader, organizationId, rb.rental.serviceId);
    return (
      <PageMain>
        <RentalBookingView
          booking={{ ...rb, rental: rb.rental }}
          organizationId={current.organization.id}
          timezone={current.organization.timezone}
          canAdjust={current.permissions.includes('payments:adjust')}
          started={Date.parse(rb.rental.startsAt) <= new Date().getTime()}
          guestsPerUnit={
            rental.state === 'ok' ? (rental.service.rental?.guestsPerUnit ?? null) : null
          }
        />
      </PageMain>
    );
  }
  // So has a stay (ADR-0022).
  if (rb.stay !== null) {
    return (
      <PageMain>
        <StayBookingView
          booking={{ ...rb, stay: rb.stay }}
          organizationId={current.organization.id}
          timezone={current.organization.timezone}
          canAdjust={current.permissions.includes('payments:adjust')}
          started={rb.stay.checkIn <= todayIn(current.organization.timezone)}
        />
      </PageMain>
    );
  }
  if (!onDeparture(rb)) notFound();
  const b = rb;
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

  const when = `${formatLocalDate(b.departure.localDate)}, ${departureTimeLabel(b.departure)}`;
  // The Booking card's facts, in the board's order. A package gives its first and last day
  // (ADR-0014); a day tour its date and time.
  const rows: [string, ReactNode][] = [];
  // A transfer's places come first (TransferBookingDetail board, ADR-0020 decision 4).
  const { routeFrom, routeTo } = b.departure;
  const transfer = routeFrom !== null && routeTo !== null;
  if (transfer) {
    rows.push([`Pick up in ${routeFrom}`, b.pickupPlace ?? '']);
    if (b.dropoffPlace) rows.push([`Drop off in ${routeTo}`, b.dropoffPlace]);
  }
  if (tripDays > 1) {
    rows.push(['Starts', when]);
    rows.push([
      'Ends',
      `${formatLocalDate(tripEnd(b.departure.localDate, tripDays))} · ${tripDays} days`,
    ]);
  } else {
    rows.push(['Departure', when]);
  }
  rows.push([
    'Party',
    `${partyLabel(b)}${b.isPrivate ? ` · ${transfer ? 'whole vehicle' : 'private trip'} (${b.seatsHeld} seats)` : ''}`,
  ]);
  rows.push([
    'Phone',
    <a
      key="phone"
      href={`tel:${b.guest.phone.replace(/[^\d+]/g, '')}`}
      className="underline underline-offset-4"
    >
      {b.guest.phone}
    </a>,
  ]);
  if (b.guest.email) {
    rows.push([
      'Email',
      <span key="email" className="break-all">
        {b.guest.email}
      </span>,
    ]);
  }
  rows.push(['Came from', `${sourceLabel(b.source)}${b.sourceNote ? ` · ${b.sourceNote}` : ''}`]);
  rows.push([
    'Booked',
    `${formatInstant(b.createdAt, timezone)}${b.createdBy ? ` by ${b.createdBy.name}` : ''}`,
  ]);
  // How an online booking came in: a request the team answered, or booked at once.
  if (b.request) {
    rows.push([
      'Request',
      <span key="request" data-testid="request-answer">
        {b.request.approvedAt
          ? `Approved ${formatInstant(b.request.approvedAt, timezone)}${b.request.approvedBy ? ` by ${b.request.approvedBy.name}` : ''}`
          : awaitingAnswer
            ? 'Waiting for your answer'
            : 'Not approved'}
      </span>,
    ]);
  } else if (b.source === 'ONLINE') {
    rows.push(['Request', 'Instant booking']);
  }

  return (
    <PageMain>
      <Link
        href={`${base}?${new URLSearchParams({ date: b.departure.localDate })}`}
        className="self-start text-sm font-medium text-primary hover:underline"
      >
        ← Bookings
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="grid min-w-0 gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight break-words">{b.guest.name}</h1>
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
            <ServiceTypeBadge kind={transfer ? 'TRANSFER' : 'TOUR'} />
          </div>
          <p className="text-sm break-words text-muted-foreground">
            Reference <span className="font-mono text-foreground">{b.reference}</span> ·{' '}
            {transfer ? `${routeFrom} → ${routeTo}` : b.departure.serviceName} · {when}
          </p>
        </div>
        {!awaitingAnswer && (
          <BookingHeaderActions
            organizationId={current.organization.id}
            booking={b}
            started={started}
          />
        )}
      </div>

      {b.status === 'PENDING' &&
        b.depositAmount !== null &&
        (b.request === null || b.request.approvedAt !== null) && (
          <p
            className="rounded-lg border border-warning/40 bg-warning-subtle px-4 py-3 text-sm text-warning-text"
            data-testid="hold"
          >
            Waiting for the guest&apos;s online deposit of{' '}
            {formatMoney(b.depositAmount, b.currency)}.
            {b.holdExpiresAt
              ? ` The seats are held until ${formatInstant(b.holdExpiresAt, timezone)}, then released if it is not paid.`
              : ''}
          </p>
        )}

      {awaitingAnswer && (
        <RequestActions
          organizationId={current.organization.id}
          booking={b}
          timezone={timezone}
          tooLateToPay={Date.parse(b.departure.startsAt) - now < REQUEST_PAY_MIN_MINUTES * 60_000}
        />
      )}

      {/* Booking and History on the left, Payments beside them; on a phone, Payments comes
          after Booking. */}
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(300px,1fr)]">
        <section
          className="flex flex-col gap-4 rounded-xl border bg-card p-6"
          aria-labelledby="booking-heading"
        >
          <h2 id="booking-heading" className="text-base font-semibold">
            Booking
          </h2>
          <dl className="grid gap-x-6 gap-y-4 text-sm sm:grid-cols-2">
            {rows.map(([label, value]) => (
              <div key={label} className="min-w-0">
                <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
                <dd className="mt-1 break-words">{value}</dd>
              </div>
            ))}
          </dl>
          {b.notes && (
            <div className="border-t pt-4 text-sm">
              <h3 className="text-xs font-medium text-muted-foreground">Notes</h3>
              <p className="mt-1 break-words whitespace-pre-line">{b.notes}</p>
            </div>
          )}
          {/* A waiting request is declined rather than cancelled. */}
          {!awaitingAnswer && (
            <CancelBooking organizationId={current.organization.id} booking={b} />
          )}
        </section>

        <PaymentsPanel
          organizationId={current.organization.id}
          booking={b}
          timezone={timezone}
          canAdjust={canAdjust}
        />
        <section
          className="flex flex-col gap-3 rounded-xl border bg-card p-6 lg:col-start-1"
          aria-labelledby="history-heading"
        >
          <h2 id="history-heading" className="text-base font-semibold">
            History
          </h2>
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
      </div>
    </PageMain>
  );
}
