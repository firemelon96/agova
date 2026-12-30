import type { BookingDetail } from '@agova/validation';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { ServiceTypeBadge } from '@/components/service-type-badge';
import { Badge } from '@/components/ui/badge';
import { shortMoney } from '@/lib/accommodation';
import { bookingStatusLabel, formatInstant, paymentLabel, sourceLabel } from '@/lib/bookings';
import { todayIn } from '@/lib/departures';
import { formatMoney } from '@/lib/services';
import {
  checkInLine,
  checkOutLine,
  refundDueLine,
  nightRows,
  stayName,
  stayGuestsLine,
  staySpan,
} from '@/lib/stay-booking';
import { BookingHeaderActions, CancelBooking } from './booking-actions';
import { PaymentsPanel } from './payments-panel';

type StayBookingDetail = BookingDetail & { stay: NonNullable<BookingDetail['stay']> };

/**
 * A stay's page (ADR-0022, board StayBookingDetail): the room, the guests, the nights and what each
 * one cost when it was booked, then payments and history as on any booking. Dates and rooms don't
 * change: staff cancel and book again.
 */
export function StayBookingView({
  booking: b,
  organizationId,
  timezone,
  canAdjust,
  started,
}: {
  booking: StayBookingDetail;
  organizationId: string;
  timezone: string;
  canAdjust: boolean;
  /** Whether the check-in day had come when the page was rendered. */
  started: boolean;
}) {
  const s = b.stay;
  const money = paymentLabel(b.payment);
  // The day it was cancelled, or today for one that still can be.
  const cancelledAt = b.history.findLast((h) => h.toStatus === 'CANCELLED')?.at;
  const cancelled = b.status === 'CANCELLED';
  const refund = refundDueLine(
    b,
    todayIn(timezone, cancelled && cancelledAt ? new Date(cancelledAt) : undefined),
    cancelled,
  );
  const base = `/o/${organizationId}/bookings`;
  const rows: [string, ReactNode][] = [
    ['Room', stayName(s)],
    ['Guests', stayGuestsLine(b, s.nights)],
    ['Check-in', checkInLine(s.checkIn, s.checkInMinute)],
    ['Check-out', checkOutLine(s.checkOut, s.checkOutMinute)],
    ['Address', s.place],
  ];
  rows.push(['Came from', `${sourceLabel(b.source)}${b.sourceNote ? ` · ${b.sourceNote}` : ''}`]);
  rows.push([
    'Booked',
    `${formatInstant(b.createdAt, timezone)}${b.createdBy ? ` by ${b.createdBy.name}` : ''}`,
  ]);

  return (
    <>
      <Link
        href={`${base}?${new URLSearchParams({ view: 'list', from: s.checkIn, to: s.checkOut })}`}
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
            <ServiceTypeBadge kind="ACCOMMODATION" />
          </div>
          <p className="text-sm break-words text-muted-foreground">
            Reference <span className="font-mono text-foreground">{b.reference}</span> ·{' '}
            {stayName(s)} · {staySpan(s)}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <CancelBooking organizationId={organizationId} booking={b} inHeader refund={refund} />
          <BookingHeaderActions organizationId={organizationId} booking={b} started={started} />
        </div>
      </div>

      {b.status === 'PENDING' && b.depositAmount !== null && (
        <p
          className="rounded-lg border border-warning/40 bg-warning-subtle px-4 py-3 text-sm text-warning-text"
          data-testid="hold"
        >
          Waiting for the guest&apos;s online deposit of {formatMoney(b.depositAmount, b.currency)}.
          {b.holdExpiresAt
            ? ` The rooms are held until ${formatInstant(b.holdExpiresAt, timezone)}, then released if it is not paid.`
            : ''}
        </p>
      )}

      {cancelled && refund && (
        <p
          className="rounded-lg border border-warning/40 bg-warning-subtle px-4 py-3 text-sm text-warning-text"
          data-testid="refund-due"
        >
          {refund} Send a refund yourself, then record it under Payments.
        </p>
      )}

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(300px,1fr)]">
        <section
          className="flex flex-col gap-4 rounded-xl border bg-card p-6"
          aria-labelledby="booking-heading"
        >
          <h2 id="booking-heading" className="text-base font-semibold">
            Stay
          </h2>
          <dl className="grid gap-x-6 gap-y-4 text-sm sm:grid-cols-2">
            {rows.map(([label, value]) => (
              <div key={label} className="min-w-0">
                <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
                <dd className="mt-1 break-words">{value}</dd>
              </div>
            ))}
          </dl>
          <div className="grid gap-2 border-t pt-4 text-sm" data-testid="price-by-night">
            <div>
              <h3 className="font-semibold">Price by night</h3>
              <p className="text-xs text-muted-foreground">
                Saved when it was booked. Later price changes don’t touch it.
              </p>
            </div>
            <dl className="grid gap-2 tabular-nums">
              {nightRows(b.price.lines, b.currency).map((row) => (
                <div key={row.label} className="flex justify-between gap-4">
                  <dt>
                    {row.label}
                    {row.season && <span className="text-muted-foreground"> · {row.season}</span>}
                  </dt>
                  <dd>{shortMoney(row.amount, b.currency)}</dd>
                </div>
              ))}
              {b.price.overrideReason !== null && (
                <div className="flex justify-between gap-4 text-muted-foreground">
                  <dt>Price changed by staff · {b.price.overrideReason}</dt>
                  <dd>{shortMoney(b.price.priceAmount, b.currency)}</dd>
                </div>
              )}
              <div className="flex justify-between gap-4 border-t pt-2 font-semibold">
                <dt>Total</dt>
                <dd>{shortMoney(b.price.totalAmount, b.currency)}</dd>
              </div>
            </dl>
          </div>
          {b.notes && (
            <div className="border-t pt-4 text-sm">
              <h3 className="text-xs font-medium text-muted-foreground">Notes</h3>
              <p className="mt-1 break-words whitespace-pre-line">{b.notes}</p>
            </div>
          )}
        </section>

        <div className="flex min-w-0 flex-col gap-6 lg:col-start-2 lg:row-span-2 lg:row-start-1">
          <section
            className="flex flex-col gap-4 rounded-xl border bg-card p-6"
            aria-labelledby="guest-heading"
          >
            <h2 id="guest-heading" className="text-base font-semibold">
              Guest
            </h2>
            <dl className="grid gap-4 text-sm">
              <div>
                <dt className="text-xs font-medium text-muted-foreground">Phone</dt>
                <dd className="mt-1">
                  <a
                    href={`tel:${b.guest.phone.replace(/[^\d+]/g, '')}`}
                    className="underline underline-offset-4"
                  >
                    {b.guest.phone}
                  </a>
                </dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-muted-foreground">Email</dt>
                <dd className="mt-1 break-all">{b.guest.email ?? 'None given'}</dd>
              </div>
            </dl>
          </section>
          <PaymentsPanel
            organizationId={organizationId}
            booking={b}
            timezone={timezone}
            canAdjust={canAdjust}
            showLines={false}
          />
        </div>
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
