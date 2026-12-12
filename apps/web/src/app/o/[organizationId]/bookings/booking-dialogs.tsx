'use client';

import { EDITABLE_STATUSES } from '@agova/booking';
import {
  departureKey,
  departuresResponseSchema,
  REQUEST_PAY_MIN_MINUTES,
  servicesResponseSchema,
  type Booking,
  type BookingDetail,
} from '@agova/validation';
import { Globe } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState, type ReactNode } from 'react';
import { Notice } from '@/components/notice';
import { TextLink } from '@/components/text-link';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { apiRequest } from '@/lib/api-client';
import {
  awaitingAnswer,
  bookableDepartures,
  bookingStatusLine,
  departureSeatsLine,
  formatInstant,
  partyLabel,
  paymentLabel,
  sourceLabel,
  type BookableDeparture,
} from '@/lib/bookings';
import { departureTimeLabel, formatLocalDate } from '@/lib/departures';
import { formatMoney } from '@/lib/services';
import { RequestActions } from './[bookingId]/request-actions';
import { EditBookingForm } from './edit-booking-form';
import { NewBookingForm } from './new/new-booking-form';

const EDITABLE: ReadonlySet<string> = new Set(EDITABLE_STATUSES);

/**
 * A booking from the calendar (owner decision, 2026-12-09; wireframes canvas, Bookings calendar):
 * a preview with where it stands, the departure's seats and, for a guest's request, Approve and
 * Decline; "Edit" for the guest and notes, and "Open booking" for payments, cancelling and the
 * rest.
 */
export function BookingDialog({
  organizationId,
  booking,
  seats,
  tripDays,
  timezone,
  now,
  onOpenChange,
  onSaved,
}: {
  organizationId: string;
  /** The booking shown; null closes the dialog. */
  booking: Booking | null;
  /** Its departure's seats, when they could be read. */
  seats: { capacity: number; seatsTaken: number } | undefined;
  /** The trip's days: more than 1 for a package (ADR-0014). */
  tripDays: number;
  timezone: string;
  /** The organization's wall-clock time, `YYYY-MM-DDTHH:mm:ss`. */
  now: string;
  onOpenChange: (open: boolean) => void;
  onSaved: (booking: BookingDetail) => void;
}) {
  return (
    <Dialog open={booking !== null} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-xl">
        {/* Keyed, so each booking opens on its summary. */}
        {booking && (
          <BookingPanel
            key={booking.id}
            organizationId={organizationId}
            booking={booking}
            seats={seats}
            tripDays={tripDays}
            timezone={timezone}
            now={now}
            onSaved={onSaved}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function BookingPanel({
  organizationId,
  booking,
  seats,
  tripDays,
  timezone,
  now,
  onSaved,
}: {
  organizationId: string;
  booking: Booking;
  seats: { capacity: number; seatsTaken: number } | undefined;
  /** The trip's days: more than 1 for a package (ADR-0014). */
  tripDays: number;
  timezone: string;
  now: string;
  onSaved: (booking: BookingDetail) => void;
}) {
  const [editing, setEditing] = useState(false);
  return (
    <>
      <DialogHeader>
        <DialogTitle>{editing ? 'Edit booking' : booking.guest.name}</DialogTitle>
        <DialogDescription data-testid="booking-status-line">
          {editing
            ? `${booking.departure.serviceName} · Ref. ${booking.reference}`
            : `${bookingStatusLine(booking, timezone)} · Ref. ${booking.reference}`}
        </DialogDescription>
      </DialogHeader>
      {editing ? (
        <EditBookingForm
          organizationId={organizationId}
          booking={booking}
          onCancel={() => setEditing(false)}
          onSaved={(saved) => {
            setEditing(false);
            onSaved(saved);
          }}
        />
      ) : (
        <BookingSummary
          organizationId={organizationId}
          booking={booking}
          seats={seats}
          tripDays={tripDays}
          timezone={timezone}
          now={now}
          onEdit={() => setEditing(true)}
        />
      )}
    </>
  );
}

function BookingSummary({
  organizationId,
  booking,
  seats,
  tripDays,
  timezone,
  now,
  onEdit,
}: {
  organizationId: string;
  booking: Booking;
  seats: { capacity: number; seatsTaken: number } | undefined;
  /** The trip's days: more than 1 for a package (ADR-0014). */
  tripDays: number;
  timezone: string;
  now: string;
  onEdit: () => void;
}) {
  const payment = paymentLabel(booking.payment);
  const editable = EDITABLE.has(booking.status);
  const waiting = awaitingAnswer(booking);
  // Minutes from now to the start, on the organization's clock (both are its local times).
  const minutesToStart =
    (Date.parse(`${booking.departure.localDate}T${booking.departure.localTime}:00Z`) -
      Date.parse(`${now}Z`)) /
    60_000;
  const rows: [string, ReactNode][] = [
    ['Trip', booking.departure.serviceName],
    [
      'When',
      `${formatLocalDate(booking.departure.localDate)}, ${departureTimeLabel(booking.departure)}${tripDays > 1 ? ` · ${tripDays} days` : ''}`,
    ],
    ['Party', `${partyLabel(booking)}${booking.isPrivate ? ' · private' : ''}`],
    [
      'Total',
      `${formatMoney(booking.price.totalAmount, booking.currency)} · ${payment.label.toLowerCase()}`,
    ],
    ...(seats ? [['Departure', departureSeatsLine(seats, booking)] as [string, ReactNode]] : []),
    ...(waiting && booking.holdExpiresAt
      ? [['Answer by', formatInstant(booking.holdExpiresAt, timezone)] as [string, ReactNode]]
      : []),
    ['Phone', booking.guest.phone],
    ['Email', booking.guest.email ?? '—'],
    [
      'Came from',
      booking.source === 'ONLINE' ? (
        <span className="inline-flex items-center gap-1">
          <Globe aria-hidden="true" className="size-3.5" /> {sourceLabel(booking.source)}
        </span>
      ) : (
        [sourceLabel(booking.source), booking.sourceNote].filter((part) => part !== '').join(' · ')
      ),
    ],
  ];
  return (
    <div className="grid gap-5" data-testid="booking-summary">
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
        {rows.map(([term, value]) => (
          <div key={term} className="contents">
            <dt className="text-muted-foreground">{term}</dt>
            <dd className="min-w-0 break-words">{value}</dd>
          </div>
        ))}
        {booking.notes !== '' && (
          <div className="contents">
            <dt className="text-muted-foreground">Notes</dt>
            <dd className="min-w-0 break-words whitespace-pre-line">{booking.notes}</dd>
          </div>
        )}
      </dl>
      {waiting && (
        <RequestActions
          organizationId={organizationId}
          booking={booking}
          timezone={timezone}
          tooLateToPay={minutesToStart < REQUEST_PAY_MIN_MINUTES}
        />
      )}
      <div className="flex flex-wrap justify-end gap-2">
        {editable && (
          <Button type="button" variant="outline" onClick={onEdit} data-testid="booking-edit">
            Edit
          </Button>
        )}
        <Button asChild variant={waiting ? 'outline' : 'default'}>
          <Link href={`/o/${organizationId}/bookings/${booking.id}`}>Open booking</Link>
        </Button>
      </div>
    </div>
  );
}

type DayState =
  { state: 'loading' } | { state: 'error' } | { state: 'ok'; departures: BookableDeparture[] };

/** Loads the departures staff can still book on `date`, through the web origin (ADR-0009). */
function useBookableDepartures(organizationId: string, date: string | null): DayState {
  const [result, setResult] = useState<{ date: string; day: DayState } | null>(null);
  useEffect(() => {
    if (date === null) return;
    let live = true;
    const base = `/api/v1/organizations/${organizationId}` as const;
    void (async () => {
      let day: DayState;
      try {
        const [departuresRes, servicesRes] = await Promise.all([
          apiRequest(`${base}/departures?${new URLSearchParams({ from: date, to: date })}`, 'GET'),
          apiRequest(`${base}/services`, 'GET'),
        ]);
        const departures =
          departuresRes.ok && departuresResponseSchema.safeParse(await departuresRes.json());
        const services =
          servicesRes.ok && servicesResponseSchema.safeParse(await servicesRes.json());
        day =
          departures && departures.success && services && services.success
            ? {
                state: 'ok',
                departures: bookableDepartures(departures.data.departures, services.data.services),
              }
            : { state: 'error' };
      } catch {
        day = { state: 'error' };
      }
      if (live) setResult({ date, day });
    })();
    return () => {
      live = false;
    };
  }, [organizationId, date]);
  return result !== null && result.date === date ? result.day : { state: 'loading' };
}

/**
 * "New booking" from the calendar (owner decision, 2026-12-09): the staff booking form for a day
 * picked on the calendar or in the dialog. The API checks the seats again when saving.
 */
export function NewBookingDialog({
  organizationId,
  currency,
  today,
  latest,
  date,
  onDateChange,
  onOpenChange,
  onCreated,
}: {
  organizationId: string;
  currency: string;
  today: string;
  latest: string;
  /** The day being booked; null closes the dialog. */
  date: string | null;
  onDateChange: (date: string) => void;
  onOpenChange: (open: boolean) => void;
  onCreated: (booking: BookingDetail) => void;
}) {
  const day = useBookableDepartures(organizationId, date);
  return (
    <Dialog open={date !== null} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-2xl">
        {date !== null && (
          <>
            <DialogHeader>
              <DialogTitle>New booking</DialogTitle>
              <DialogDescription>{formatLocalDate(date)}</DialogDescription>
            </DialogHeader>
            <div className="grid max-w-48 gap-2">
              <Label htmlFor="new-booking-date">Date</Label>
              <Input
                id="new-booking-date"
                type="date"
                value={date}
                min={today}
                max={latest}
                onChange={(e) => {
                  const value = e.target.value;
                  if (value >= today && value <= latest) onDateChange(value);
                }}
              />
            </div>
            {day.state === 'loading' ? (
              <p className="text-sm text-muted-foreground" role="status">
                Loading departures…
              </p>
            ) : day.state === 'error' ? (
              <Notice tone="error">
                We could not load this day&apos;s departures right now. Please try again shortly.
              </Notice>
            ) : day.departures.length === 0 ? (
              <Notice tone="info">
                No departures left to book on this day. Pick another date, or{' '}
                <TextLink href={`/o/${organizationId}/departures`}>see the departures</TextLink>.
              </Notice>
            ) : (
              <NewBookingForm
                key={date}
                organizationId={organizationId}
                currency={currency}
                departures={day.departures}
                departureKey={
                  day.departures.length === 1 ? departureKey(day.departures[0]!.departure) : ''
                }
                onCreated={onCreated}
              />
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
