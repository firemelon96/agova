'use client';

import { EDITABLE_STATUSES } from '@agova/booking';
import { REQUEST_PAY_MIN_MINUTES } from '@agova/validation';
import {
  departureBooking,
  type DepartureBooking as Booking,
  type DepartureBookingDetail as BookingDetail,
} from '@/lib/bookings';
import { Clock, Globe, X } from 'lucide-react';
import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  awaitingAnswer,
  bookingStatusLine,
  departureSeatsLine,
  formatInstant,
  partyLabel,
  paymentLabel,
  privateWord,
  sourceLabel,
} from '@/lib/bookings';
import { departureTimeLabel, formatLocalDate } from '@/lib/departures';
import { eventTone, tripEnd } from '@/lib/calendar';
import { formatMoney } from '@/lib/services';
import { RequestActions } from './[bookingId]/request-actions';
import { EditBookingForm } from './edit-booking-form';

const EDITABLE: ReadonlySet<string> = new Set(EDITABLE_STATUSES);

/**
 * A booking from the calendar (owner decision, 2026-12-09; wireframes canvas, Bookings calendar):
 * a preview with where it stands, the departure's seats and, for a guest's request, Approve and
 * Decline; "Edit" for the guest and notes, and "Open booking" for payments, cancelling and the
 * rest. A dialog on smaller screens; wide screens show it in `BookingAside`, beside the calendar.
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
            Heading={DialogHeading}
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

type HeadingProps = {
  booking: Booking;
  editing: boolean;
  title: string;
  description: string;
  /** Where the booking stands: "Pending · waiting for your answer". */
  statusLine: string;
  /** Set when the preview can be closed from its heading (the side panel). */
  onClose?: () => void;
};

function DialogHeading({ title, description }: HeadingProps) {
  return (
    <DialogHeader>
      <DialogTitle>{title}</DialogTitle>
      <DialogDescription data-testid="booking-status-line">{description}</DialogDescription>
    </DialogHeader>
  );
}

const BADGE_TONES = {
  confirmed: 'success',
  pending: 'warning',
  done: 'secondary',
  cancelled: 'danger',
} as const;

function AsideHeading({ booking, editing, title, description, statusLine, onClose }: HeadingProps) {
  return (
    <div className="flex items-start justify-between gap-2">
      <div className="grid min-w-0 gap-1.5">
        {editing ? (
          <p className="text-xs text-muted-foreground">{description}</p>
        ) : (
          <Badge
            variant={BADGE_TONES[eventTone(booking.status)]}
            className="justify-self-start whitespace-normal"
            data-testid="booking-status-line"
          >
            {booking.status === 'PENDING' && <Clock aria-hidden="true" />}
            {statusLine}
          </Badge>
        )}
        <h2 id="booking-preview-title" className="text-base font-semibold break-words">
          {title}
        </h2>
        {!editing && (
          <p className="text-xs text-muted-foreground">
            Ref. <span className="font-mono">{booking.reference}</span>
          </p>
        )}
      </div>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        onClick={onClose}
        aria-label="Close preview"
      >
        <X aria-hidden="true" />
      </Button>
    </div>
  );
}

/**
 * The booking preview beside the calendar on wide screens (Current app board, Bookings: month):
 * where it stands as a badge over the guest's name, then the same summary and actions as the
 * dialog.
 */
export function BookingAside({
  onClose,
  ...props
}: Omit<Parameters<typeof BookingDialog>[0], 'booking' | 'onOpenChange'> & {
  booking: Booking;
  onClose: () => void;
}) {
  return (
    <aside
      aria-labelledby="booking-preview-title"
      className="grid min-w-0 flex-[1_1_300px] content-start gap-4 rounded-xl border bg-card p-5 shadow-md xl:max-w-[360px]"
      data-testid="booking-aside"
    >
      <BookingPanel key={props.booking.id} Heading={AsideHeading} onClose={onClose} {...props} />
    </aside>
  );
}

function BookingPanel({
  Heading,
  onClose,
  organizationId,
  booking,
  seats,
  tripDays,
  timezone,
  now,
  onSaved,
}: {
  Heading: (props: HeadingProps) => ReactNode;
  onClose?: () => void;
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
      <Heading
        booking={booking}
        editing={editing}
        {...(onClose ? { onClose } : {})}
        title={editing ? 'Edit booking' : booking.guest.name}
        statusLine={bookingStatusLine(booking, timezone)}
        description={
          editing
            ? `${booking.departure.serviceName} · Ref. ${booking.reference}`
            : `${bookingStatusLine(booking, timezone)} · Ref. ${booking.reference}`
        }
      />
      {editing ? (
        <EditBookingForm
          organizationId={organizationId}
          booking={booking}
          onCancel={() => setEditing(false)}
          onSaved={(saved) => {
            setEditing(false);
            onSaved(departureBooking(saved));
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
    // A package gives its first and last day (ADR-0014); a day tour its date and time.
    ...((tripDays > 1
      ? [
          [
            'Starts',
            `${formatLocalDate(booking.departure.localDate)}, ${departureTimeLabel(booking.departure)}`,
          ],
          [
            'Ends',
            `${formatLocalDate(tripEnd(booking.departure.localDate, tripDays))} · ${tripDays} days`,
          ],
        ]
      : [
          [
            'When',
            `${formatLocalDate(booking.departure.localDate)}, ${departureTimeLabel(booking.departure)}`,
          ],
        ]) as [string, ReactNode][]),
    ['Party', `${partyLabel(booking)}${booking.isPrivate ? ` · ${privateWord(booking)}` : ''}`],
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
