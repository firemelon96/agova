import type { BookingDetail } from '@agova/validation';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { ServiceTypeBadge } from '@/components/service-type-badge';
import { Badge } from '@/components/ui/badge';
import { bookingStatusLabel, formatInstant, paymentLabel, sourceLabel } from '@/lib/bookings';
import { formatLocalDate } from '@/lib/departures';
import { guestsLabel, lengthLabel, rentalSpan } from '@/lib/rental-booking';
import { serviceTypeOf } from '@/lib/service-types';
import { formatMoney } from '@/lib/services';
import { BookingHeaderActions, CancelBooking } from './booking-actions';
import { PaymentsPanel } from './payments-panel';

type RentalBookingDetail = BookingDetail & { rental: NonNullable<BookingDetail['rental']> };

/**
 * A rental booking's page (ADR-0021 task 8, board RentalBookingDetail): the item and how many,
 * the guests, pick-up and return, where, what is held at pick-up, then the guest, payments and
 * history as on any booking. There is no Change dates (decision 11): staff cancel and book again.
 */
export function RentalBookingView({
  booking: b,
  organizationId,
  timezone,
  canAdjust,
  guestsPerUnit,
  started,
}: {
  booking: RentalBookingDetail;
  organizationId: string;
  timezone: string;
  canAdjust: boolean;
  /** The rental's guests per item, as set now; null if the rental could not be read. */
  guestsPerUnit: number | null;
  /** Whether the items were due out when the page was rendered. */
  started: boolean;
}) {
  const r = b.rental;
  const money = paymentLabel(b.payment);
  const base = `/o/${organizationId}/bookings`;
  const rows: [string, ReactNode][] = [
    ['Item', `${r.serviceName} × ${r.count}`],
    [
      'Guests',
      `${guestsLabel(b.adults)}${guestsPerUnit !== null ? ` (up to ${guestsPerUnit} per item)` : ''}`,
    ],
    ['Pick-up', `${formatLocalDate(r.localDate)} · ${r.localTime}`],
    [
      'Return',
      `${formatLocalDate(r.returnDate)} · ${r.returnTime} · ${lengthLabel(r.unit, r.length)}`,
    ],
    ['Where', r.place],
    [
      'Phone',
      <a
        key="phone"
        href={`tel:${b.guest.phone.replace(/[^\d+]/g, '')}`}
        className="underline underline-offset-4"
      >
        {b.guest.phone}
      </a>,
    ],
  ];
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

  return (
    <>
      <Link
        href={`${base}?${new URLSearchParams({ view: 'week', date: r.localDate, type: serviceTypeOf('RENTAL').slug })}`}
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
                b.status === 'CANCELLED' || b.status === 'EXPIRED'
                  ? 'danger'
                  : b.status === 'CONFIRMED'
                    ? 'success'
                    : b.status === 'PENDING'
                      ? 'warning'
                      : 'secondary'
              }
            >
              {bookingStatusLabel(b.status)}
            </Badge>
            <Badge data-testid="payment-status" variant={money.tone}>
              {money.label}
            </Badge>
            <ServiceTypeBadge kind="RENTAL" />
          </div>
          <p className="text-sm break-words text-muted-foreground">
            Reference <span className="font-mono text-foreground">{b.reference}</span> ·{' '}
            {r.serviceName} × {r.count} · {rentalSpan(r)}
          </p>
        </div>
        <BookingHeaderActions organizationId={organizationId} booking={b} started={started} />
      </div>

      {b.status === 'PENDING' && b.depositAmount !== null && (
        <p
          className="rounded-lg border border-warning/40 bg-warning-subtle px-4 py-3 text-sm text-warning-text"
          data-testid="hold"
        >
          Waiting for the guest&apos;s online deposit of {formatMoney(b.depositAmount, b.currency)}.
          {b.holdExpiresAt
            ? ` The items are held until ${formatInstant(b.holdExpiresAt, timezone)}, then released if it is not paid.`
            : ''}
        </p>
      )}

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(300px,1fr)]">
        <section
          className="flex flex-col gap-4 rounded-xl border bg-card p-6"
          aria-labelledby="booking-heading"
        >
          <h2 id="booking-heading" className="text-base font-semibold">
            Rental
          </h2>
          <dl className="grid gap-x-6 gap-y-4 text-sm sm:grid-cols-2">
            {rows.map(([label, value]) => (
              <div key={label} className="min-w-0">
                <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
                <dd className="mt-1 break-words">{value}</dd>
              </div>
            ))}
          </dl>
          {r.heldAtPickup && (
            <p
              className="rounded-lg border border-warning/60 bg-warning-subtle px-4 py-3 text-sm"
              data-testid="held-at-pickup"
            >
              <span className="font-semibold">Held at pick-up:</span> {r.heldAtPickup}
              <span className="block text-xs text-muted-foreground">
                Said to the guest. Kumpas records no money for it.
              </span>
            </p>
          )}
          {b.notes && (
            <div className="border-t pt-4 text-sm">
              <h3 className="text-xs font-medium text-muted-foreground">Notes</h3>
              <p className="mt-1 break-words whitespace-pre-line">{b.notes}</p>
            </div>
          )}
          <CancelBooking organizationId={organizationId} booking={b} />
        </section>

        <PaymentsPanel
          organizationId={organizationId}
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
    </>
  );
}
