import { refundTermsText } from '@agova/booking';
import { BOOKING_HOLD_MINUTES, bookingReferenceSchema, type GuestBooking } from '@agova/validation';
import { Check, Clock, Send, X } from 'lucide-react';
import Link from 'next/link';
import { Notice } from '@/components/notice';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { partyLabel } from '@/lib/bookings';
import { formatLocalDate } from '@/lib/departures';
import {
  guestBookingStatus,
  guestBookingSteps,
  priceLineLabel,
  type GuestBookingTone,
} from '@/lib/guest-booking';
import { requestState } from '@/lib/booking-requests';
import { depositState } from '@/lib/payments';
import { getGuestBooking } from '@/lib/public';
import { guestsLabel, lengthLabel } from '@/lib/rental-booking';
import { formatMoney } from '@/lib/services';
import {
  checkInLine,
  checkOutLine,
  groupedRows,
  nightsLabel,
  stayPartyLabel,
  staySpan,
} from '@/lib/stay-booking';
import { cn } from '@/lib/utils';
import { BusinessContact } from '../../../business-details';
import { isSlugShape, loadCatalog, publicContext } from '../../../data';
import { publicBase, type PublicChannel } from '@/lib/public-paths';
import { EmbedBookingBridge, OpenedFromWidget } from '@/components/embed-bridge';
import { BookingSteps } from '../../book/booking-steps';
import { RefreshWhileConfirming } from './refresh-while-confirming';

const BADGE: Record<GuestBookingTone, 'success' | 'warning' | 'info' | 'danger' | 'secondary'> = {
  success: 'success',
  warning: 'warning',
  info: 'info',
  danger: 'danger',
  neutral: 'secondary',
};

const ICON_TONE: Record<GuestBookingTone, string> = {
  success: 'border-success/30 bg-success-subtle text-success-text',
  warning: 'border-warning/40 bg-warning-subtle text-warning-text',
  info: 'border-info/30 bg-info-subtle text-info-text',
  danger: 'border-destructive/30 bg-destructive-subtle text-destructive-text',
  neutral: 'border-border bg-muted text-muted-foreground',
};

const ICON: Record<GuestBookingTone, typeof Check> = {
  success: Check,
  warning: Clock,
  info: Send,
  danger: X,
  neutral: X,
};

/**
 * The guest's booking, from the link they got when booking (ADR-0004 slice 2). View only. With a
 * deposit (ADR-0005) it shows the hold and PayMongo's page while it lasts, "confirming" while
 * PayMongo's confirmation is on its way (it is also where PayMongo sends the guest back), and
 * what became of the deposit. Laid out as the "Booking confirmed" and "Your booking" designs:
 * the booking steps, a card with the status and the reference, then the trip beside the payment.
 */
export async function BookingView({
  slug,
  reference,
  query,
  channel,
}: {
  slug: string;
  reference: string;
  query: Record<string, string | string[] | undefined>;
  channel: PublicChannel;
}) {
  const catalog = await loadCatalog(slug);
  if (catalog.state !== 'ok') return null;
  const embed = channel === 'embed';
  // The hosted "find my booking" page; the widget opens it in a new tab.
  const findPath = `${publicBase(slug, 'page')}/find`;
  const newTab = embed ? { target: '_blank', rel: 'noopener noreferrer' } : { rel: 'noreferrer' };
  const t = query['t'];
  const token = typeof t === 'string' ? t : null;
  // Only a well-formed reference reaches the API, so the path cannot be steered elsewhere.
  const ref = bookingReferenceSchema.safeParse(reference);
  const { apiBaseUrl, forwardedFor } = await publicContext();
  const result =
    token && ref.success && isSlugShape(slug)
      ? await getGuestBooking(apiBaseUrl, forwardedFor, slug, ref.data, token)
      : ({ state: 'not-found' } as const);

  if (result.state !== 'ok') {
    return (
      <div className="grid gap-4">
        <Notice tone={result.state === 'not-found' ? 'info' : 'error'}>
          {result.state === 'not-found'
            ? 'We could not find this booking. Check that you opened the whole link, or find it with your reference.'
            : 'We could not load your booking right now. Please try again shortly.'}
        </Notice>
        <div>
          <Button asChild variant="outline">
            <Link href={findPath} {...(embed ? newTab : {})}>
              Find my booking
            </Link>
          </Button>
        </div>
      </div>
    );
  }

  const { booking } = result;
  const timezone = catalog.organization.timezone;
  const profile = catalog.organization.profile;
  const wide = !embed;
  const cancelled = booking.status === 'CANCELLED' || booking.status === 'EXPIRED';
  const deposit = depositState(booking, query['checkout'] === 'done');
  const request = requestState(booking);
  const status = guestBookingStatus(booking, deposit, request, timezone);
  // A deposit asked for once the request is approved, shown in the price while it waits.
  const laterDeposit = request.kind === 'waiting' ? (booking.deposit?.amount ?? null) : null;
  const depositAhead =
    deposit.kind === 'to-pay' || deposit.kind === 'confirming' ? deposit.amount : laterDeposit;
  const Icon = ICON[status.tone];
  const row = 'flex justify-between gap-4 border-b py-3 last:border-b-0';
  // A transfer's booking carries its route (ADR-0020).
  const transfer = booking.routeFrom !== null;
  const { rental, stay } = booking;
  return (
    <div className="grid min-w-0 gap-6">
      {embed && (
        <>
          <EmbedBookingBridge status={booking.status} />
          <OpenedFromWidget businessName={booking.businessName} />
        </>
      )}
      {status.steps && (
        <BookingSteps
          steps={guestBookingSteps(
            status.steps.kind,
            stay ? staySpan(stay) : `${formatLocalDate(booking.localDate)} · ${booking.localTime}`,
            stay ? 'stay' : rental ? 'rental' : 'trip',
          )}
          current={status.steps.current}
          finished={status.steps.finished}
          compact={!wide}
        />
      )}

      <section
        aria-labelledby="booking-heading"
        className="flex flex-wrap items-center gap-4 rounded-xl border bg-card p-5 text-card-foreground sm:gap-6 sm:p-8"
        data-state={status.state}
        data-testid="booking-status-card"
      >
        <span
          aria-hidden="true"
          className={cn(
            'grid size-12 flex-none place-items-center rounded-full border sm:size-16',
            ICON_TONE[status.tone],
          )}
        >
          <Icon className="size-6 sm:size-8" strokeWidth={2.5} />
        </span>
        <div className="grid min-w-0 flex-[1_1_20rem] gap-1.5">
          <Badge
            variant={BADGE[status.tone]}
            className="justify-self-start"
            data-testid="booking-status"
          >
            {status.badge}
          </Badge>
          <h2
            id="booking-heading"
            className={cn('text-2xl font-semibold tracking-tight', wide && 'sm:text-3xl')}
          >
            {status.heading}
          </h2>
          <p className="text-sm text-muted-foreground" data-testid={status.state}>
            {status.line}
            {embed &&
              deposit.kind === 'to-pay' &&
              ' PayMongo opens in a new tab. Come back here once you have paid: this page updates by itself.'}
          </p>
        </div>
        <div className="grid flex-none justify-items-end gap-0.5 rounded-lg border border-primary/25 bg-accent px-4 py-3">
          <span className="text-xs text-primary">Reference</span>
          <span
            className="font-mono text-xl leading-7 font-bold tracking-[0.08em]"
            data-testid="reference"
          >
            {booking.reference}
          </span>
        </div>
        {deposit.kind === 'to-pay' && (
          <Button asChild size="lg" className="h-11 w-full" data-testid="deposit-to-pay">
            <a href={deposit.payUrl} {...newTab}>
              Pay deposit {formatMoney(deposit.amount, booking.currency)}
            </a>
          </Button>
        )}
        {deposit.kind === 'confirming' && deposit.payUrl && (
          <p className="w-full text-sm">
            Did not finish paying?{' '}
            <a href={deposit.payUrl} {...newTab} className="font-medium underline">
              Pay the deposit
            </a>
          </p>
        )}
      </section>
      {/* In the widget the guest pays in another tab: keep asking until the hold ends, less often
          than while confirming (public reads are limited per IP, often shared), and at once when
          the guest comes back to this tab. */}
      {embed && deposit.kind === 'to-pay' && (
        <RefreshWhileConfirming forMs={(BOOKING_HOLD_MINUTES + 1) * 60_000} everyMs={30_000} />
      )}
      {deposit.kind === 'confirming' && <RefreshWhileConfirming />}

      <div
        className={cn('grid gap-6', wide && 'lg:grid-cols-[minmax(0,1fr)_22.5rem] lg:items-start')}
      >
        <section
          aria-labelledby="trip-heading"
          className="grid min-w-0 gap-2 rounded-xl border bg-card p-5 text-card-foreground sm:p-6"
        >
          <h3 id="trip-heading" className="text-lg font-semibold">
            {stay ? 'Your stay' : rental ? 'Your rental' : transfer ? 'Your transfer' : 'Your trip'}
          </h3>
          <dl className="text-sm">
            <div className={row}>
              <dt className="text-muted-foreground">
                {stay ? 'Room' : rental ? 'Item' : transfer ? 'Transfer' : 'Trip'}
              </dt>
              <dd className="flex min-w-0 flex-wrap items-center justify-end gap-2 text-right font-medium break-words">
                <span className="min-w-0 break-words">
                  {booking.serviceName}
                  {rental ? ` × ${rental.count}` : ''}
                  {stay && stay.rooms > 1 ? ` × ${stay.rooms}` : ''}
                </span>
                {booking.isPrivate && (
                  <Badge variant="secondary">{transfer ? 'Whole vehicle' : 'Private trip'}</Badge>
                )}
              </dd>
            </div>
            {transfer && (
              <div className={row}>
                <dt className="text-muted-foreground">Route</dt>
                <dd className="min-w-0 text-right font-medium break-words" data-testid="route">
                  {booking.routeFrom} to {booking.routeTo}
                </dd>
              </div>
            )}
            {stay ? (
              <StayRows stay={stay} row={row} />
            ) : rental ? (
              <RentalRows booking={booking} rental={rental} row={row} />
            ) : (
              <div className={row}>
                <dt className="text-muted-foreground">When</dt>
                <dd className="text-right font-medium">
                  {formatLocalDate(booking.localDate)}, leaves {booking.localTime}
                  {booking.periodName ? ` (${booking.periodName})` : ''}
                </dd>
              </div>
            )}
            {/* Shown as text; one that reads like a web address comes hidden (ADR-0020). */}
            {transfer && booking.pickupPlace && (
              <div className={row}>
                <dt className="text-muted-foreground">Pick-up</dt>
                <dd className="min-w-0 text-right font-medium break-words" data-testid="pickup">
                  {booking.pickupPlace}
                </dd>
              </div>
            )}
            {transfer && booking.dropoffPlace && (
              <div className={row}>
                <dt className="text-muted-foreground">Drop-off</dt>
                <dd className="min-w-0 text-right font-medium break-words" data-testid="dropoff">
                  {booking.dropoffPlace}
                </dd>
              </div>
            )}
            <div className={row}>
              <dt className="text-muted-foreground">Guests</dt>
              <dd className="text-right font-medium">
                {stay
                  ? stayPartyLabel(booking)
                  : rental
                    ? guestsLabel(booking.adults)
                    : partyLabel(booking)}
              </dd>
            </div>
            <div className={row}>
              <dt className="text-muted-foreground">Booked by</dt>
              <dd className="min-w-0 text-right font-medium break-words">
                {booking.guest.name} · {booking.guest.phone}
                {booking.guest.email ? ` · ${booking.guest.email}` : ''}
              </dd>
            </div>
          </dl>
          {!cancelled && rental?.heldAtPickup && (
            <p className="text-sm break-words" data-testid="held-at-pickup">
              <span className="font-medium">Held at pick-up: </span>
              <span className="text-muted-foreground">{rental.heldAtPickup}</span>
            </p>
          )}
          {!cancelled && !stay && profile.whatToBring && (
            <p className="text-sm break-words whitespace-pre-line text-muted-foreground">
              <span className="font-medium text-foreground">What to bring: </span>
              {profile.whatToBring}
            </p>
          )}
        </section>

        <aside
          aria-labelledby="price-heading"
          className="grid gap-3 rounded-xl border bg-card p-5 text-card-foreground sm:p-6"
        >
          <h3 id="price-heading" className="text-lg font-semibold">
            Payment
          </h3>
          <ul className="grid gap-2 text-sm">
            {stay &&
              groupedRows(booking.price.lines, booking.currency).map((r, i) => (
                <li key={i} className="flex justify-between gap-3">
                  <span>{r.label}</span>
                  <span className="tabular-nums">{formatMoney(r.amount, booking.currency)}</span>
                </li>
              ))}
            {(stay ? [] : booking.price.lines).map((l, i) => (
              <li key={i} className="flex justify-between gap-3">
                <span>
                  {priceLineLabel(l.label, transfer)}
                  {/* A rental's line already says "2 items × 3 days". */}
                  {l.kind !== 'PRIVATE' && l.kind !== 'RENTAL' ? ` × ${l.quantity}` : ''}
                  {l.collection === 'INCLUDED' ? ' (included)' : ''}
                  {l.collection === 'PAY_ON_DAY' ? ' (paid on the day)' : ''}
                </span>
                <span className="tabular-nums">{formatMoney(l.amount, booking.currency)}</span>
              </li>
            ))}
            <li className="flex justify-between gap-3 border-t pt-2 font-semibold">
              <span>Total</span>
              <span className="tabular-nums">
                {formatMoney(booking.price.totalAmount, booking.currency)}
              </span>
            </li>
            {deposit.kind === 'paid' && (
              <li
                className="flex justify-between gap-3 text-success-text"
                data-testid="deposit-paid"
              >
                <span>Deposit paid online</span>
                <span className="tabular-nums">
                  −{formatMoney(deposit.amount, booking.currency)}
                </span>
              </li>
            )}
            {depositAhead !== null && (
              <li className="flex justify-between gap-3">
                <span>
                  {laterDeposit !== null
                    ? 'Deposit, paid online once approved'
                    : 'Deposit, paid online'}
                </span>
                <span className="tabular-nums">{formatMoney(depositAhead, booking.currency)}</span>
              </li>
            )}
            {!cancelled && (
              <li
                className="flex justify-between gap-3 border-t pt-2.5 text-base font-bold"
                data-testid="to-pay"
              >
                <span>{stay ? 'To pay at check-in' : 'To pay on the day'}</span>
                <span className="tabular-nums">
                  {formatMoney(
                    depositAhead !== null
                      ? Math.max(0, booking.toPayAmount - depositAhead)
                      : booking.toPayAmount,
                    booking.currency,
                  )}
                </span>
              </li>
            )}
          </ul>
          {!cancelled && stay && stay.refundDays !== null && booking.deposit && (
            <p className="text-xs text-muted-foreground" data-testid="refund-terms">
              {refundTermsText(stay.checkIn, stay.refundDays)} If {booking.businessName} cancels,
              you get it back in full.
            </p>
          )}
          {!cancelled && profile.cancellationPolicy && (
            <p className="text-xs break-words whitespace-pre-line text-muted-foreground">
              {profile.cancellationPolicy}
            </p>
          )}
        </aside>
      </div>

      {embed ? (
        <p className="text-xs text-muted-foreground">
          Keep your reference, {booking.reference}. With it and the phone number or email you booked
          with, you can{' '}
          <a href={findPath} {...newTab} className="font-medium text-primary underline">
            find this booking again
          </a>
          . To change or cancel, contact {booking.businessName}.
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">
          Keep this page&apos;s link: it is your booking. You can also find it again with{' '}
          <Link href={findPath} className="font-medium text-primary underline">
            Find my booking
          </Link>
          , using your reference and the phone number or email you booked with. To change or cancel,
          contact {booking.businessName}.
        </p>
      )}
      <BusinessContact businessName={catalog.organization.name} profile={profile} />
    </div>
  );
}

/** A stay's check-in, check-out and address (ADR-0022), in place of a trip's "When". */
function StayRows({ stay, row }: { stay: NonNullable<GuestBooking['stay']>; row: string }) {
  const value = 'min-w-0 text-right font-medium break-words';
  return (
    <>
      <div className={row}>
        <dt className="text-muted-foreground">Check in</dt>
        <dd className={value} data-testid="stay-check-in">
          {checkInLine(stay.checkIn, stay.checkInMinute)}
        </dd>
      </div>
      <div className={row}>
        <dt className="text-muted-foreground">Check out</dt>
        <dd className={value} data-testid="stay-check-out">
          {checkOutLine(stay.checkOut, stay.checkOutMinute)} ({nightsLabel(stay.nights)})
        </dd>
      </div>
      <div className={row}>
        <dt className="text-muted-foreground">Address</dt>
        <dd className={value} data-testid="stay-place">
          {stay.place}
        </dd>
      </div>
    </>
  );
}

/** A rental's pick-up, return and place (ADR-0021), in place of a trip's "When". */
function RentalRows({
  booking,
  rental,
  row,
}: {
  booking: GuestBooking;
  rental: NonNullable<GuestBooking['rental']>;
  row: string;
}) {
  return (
    <>
      <div className={row}>
        <dt className="text-muted-foreground">Pick-up</dt>
        <dd className="text-right font-medium" data-testid="rental-pickup">
          {formatLocalDate(booking.localDate)}, {booking.localTime}
        </dd>
      </div>
      <div className={row}>
        <dt className="text-muted-foreground">Return</dt>
        <dd className="text-right font-medium" data-testid="rental-return">
          {formatLocalDate(rental.returnDate)}, {rental.returnTime} (
          {lengthLabel(rental.unit, rental.length)})
        </dd>
      </div>
      <div className={row}>
        <dt className="text-muted-foreground">Where</dt>
        <dd className="min-w-0 text-right font-medium break-words" data-testid="rental-place">
          {rental.place}
        </dd>
      </div>
    </>
  );
}
