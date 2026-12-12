import { BOOKING_HOLD_MINUTES, bookingReferenceSchema } from '@agova/validation';
import Link from 'next/link';
import { Notice } from '@/components/notice';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { bookingStatusLabel, formatInstant, partyLabel } from '@/lib/bookings';
import { departureTimeLabel, formatLocalDate } from '@/lib/departures';
import { requestState } from '@/lib/booking-requests';
import { depositState } from '@/lib/payments';
import { getGuestBooking } from '@/lib/public';
import { formatMoney } from '@/lib/services';
import { BookingPolicies, BusinessContact } from '../../business-details';
import { isSlugShape, loadCatalog, publicContext } from '../../data';
import { publicBase, type PublicChannel } from '@/lib/public-paths';
import { EmbedBookingBridge, OpenedFromWidget } from '@/components/embed-bridge';
import { RefreshWhileConfirming } from './refresh-while-confirming';

/**
 * The guest's booking, from the link they got when booking (ADR-0004 slice 2). View only. With a
 * deposit (ADR-0005) it shows the hold and PayMongo's page while it lasts, "confirming" while
 * PayMongo's confirmation is on its way (it is also where PayMongo sends the guest back), and
 * what became of the deposit.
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
  const cancelled = booking.status === 'CANCELLED' || booking.status === 'EXPIRED';
  const deposit = depositState(booking, query['checkout'] === 'done');
  const request = requestState(booking);
  // A deposit asked for once the request is approved, shown in the price while it waits.
  const laterDeposit = request.kind === 'waiting' ? (booking.deposit?.amount ?? null) : null;
  const depositAhead =
    deposit.kind === 'to-pay' || deposit.kind === 'confirming' ? deposit.amount : laterDeposit;
  const heading =
    request.kind === 'waiting'
      ? 'Your request is waiting for an answer'
      : request.kind === 'approved'
        ? 'Request approved: pay your deposit'
        : request.kind === 'declined'
          ? 'Request declined'
          : request.kind === 'unanswered'
            ? 'Request expired'
            : booking.status === 'EXPIRED'
              ? 'Booking expired'
              : booking.status === 'CANCELLED'
                ? 'Booking cancelled'
                : booking.status === 'PENDING'
                  ? 'Your booking is not confirmed yet'
                  : 'Your booking';
  return (
    <div className="grid gap-6">
      {embed && (
        <>
          <EmbedBookingBridge status={booking.status} />
          <OpenedFromWidget businessName={booking.businessName} />
        </>
      )}
      <section aria-labelledby="booking-heading" className="grid gap-4 rounded-lg border p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="grid gap-1">
            <h2 id="booking-heading" className="text-xl font-semibold tracking-tight">
              {heading}
            </h2>
            <p className="text-sm text-muted-foreground">
              Reference{' '}
              <span
                className="font-mono text-base font-semibold text-foreground"
                data-testid="reference"
              >
                {booking.reference}
              </span>
            </p>
          </div>
          <Badge
            data-testid="booking-status"
            variant={
              cancelled
                ? 'danger'
                : booking.status === 'CONFIRMED'
                  ? 'success'
                  : booking.status === 'PENDING'
                    ? 'warning'
                    : 'secondary'
            }
          >
            {request.kind === 'waiting'
              ? 'Awaiting reply'
              : request.kind === 'declined'
                ? 'Declined'
                : bookingStatusLabel(booking.status)}
          </Badge>
        </div>
        <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-muted-foreground">Trip</dt>
            <dd className="flex flex-wrap items-center gap-2 break-words">
              <span className="min-w-0 break-words">{booking.serviceName}</span>
              {booking.isPrivate && <Badge variant="secondary">Private trip</Badge>}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">When</dt>
            <dd>
              {formatLocalDate(booking.localDate)}, {departureTimeLabel(booking)}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Who</dt>
            <dd>{partyLabel(booking)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Booked by</dt>
            <dd className="break-words">
              {booking.guest.name} · {booking.guest.phone}
              {booking.guest.email ? ` · ${booking.guest.email}` : ''}
            </dd>
          </div>
        </dl>
      </section>

      {request.kind === 'waiting' && (
        <Notice tone="info">
          <span data-testid="request-waiting">
            {booking.businessName} answers your request
            {request.replyBy ? ` by ${formatInstant(request.replyBy, timezone)}` : ' soon'}. Your
            seats are held until then, and you pay nothing now. We email you their answer.
            {laterDeposit !== null &&
              ` If they approve, you pay a deposit of ${formatMoney(laterDeposit, booking.currency)} online to confirm.`}
          </span>
        </Notice>
      )}
      {request.kind === 'declined' && (
        <Notice tone="info">
          <span data-testid="request-declined">
            {booking.businessName} could not accept this request. Nothing was charged, and the seats
            were released. Contact them for another date or trip.
          </span>
        </Notice>
      )}
      {request.kind === 'unanswered' && (
        <Notice tone="info">
          <span data-testid="request-unanswered">
            {booking.businessName} did not answer this request in time, so it expired and the seats
            were released. Nothing was charged.
          </span>
        </Notice>
      )}
      {deposit.kind === 'to-pay' && (
        <section
          aria-labelledby="deposit-heading"
          className="grid gap-3 rounded-lg border border-warning/40 bg-warning-subtle p-4"
          data-testid="deposit-to-pay"
        >
          <h3 id="deposit-heading" className="font-semibold">
            Pay your deposit of {formatMoney(deposit.amount, booking.currency)}
          </h3>
          <p className="text-sm">
            Your seats are held
            {deposit.holdExpiresAt
              ? ` until ${formatInstant(deposit.holdExpiresAt, timezone)}`
              : ' for a short while'}
            . Pay on PayMongo&apos;s secure page to confirm your booking; if the deposit is not paid
            by then, the seats are released.
            {embed &&
              ' PayMongo opens in a new tab. Come back here once you have paid: this page updates by itself.'}
          </p>
          <div>
            <Button asChild>
              <a href={deposit.payUrl} {...newTab}>
                Pay deposit
              </a>
            </Button>
          </div>
          {/* In the widget the guest pays in another tab: keep asking until the hold ends, less
              often than while confirming (public reads are limited per IP, often shared), and at
              once when the guest comes back to this tab. */}
          {embed && (
            <RefreshWhileConfirming
              forMs={(BOOKING_HOLD_MINUTES + 1) * 60_000}
              everyMs={30_000}
            />
          )}
        </section>
      )}
      {deposit.kind === 'confirming' && (
        <>
          <RefreshWhileConfirming />
          <Notice tone="info">
            <span data-testid="deposit-confirming">
              Waiting for PayMongo to confirm your deposit of{' '}
              {formatMoney(deposit.amount, booking.currency)}. This page updates by itself; it
              usually takes less than a minute. If you did not pay, the seats are released when the
              hold ends.
            </span>
          </Notice>
          {deposit.payUrl && (
            <p className="text-sm">
              Did not finish paying?{' '}
              <a href={deposit.payUrl} {...newTab} className="font-medium underline">
                Pay the deposit
              </a>
            </p>
          )}
        </>
      )}
      {deposit.kind === 'expired' && (
        <Notice tone="info">
          <span data-testid="deposit-expired">
            The deposit was not paid in time, so the seats were released. You can book again if
            seats are left.
          </span>
        </Notice>
      )}
      {deposit.kind === 'refund-due' && (
        <Notice tone="info">
          <span data-testid="deposit-refund">
            Your deposit of {formatMoney(deposit.amount, booking.currency)} was received, but this
            booking is no longer active. Contact {booking.businessName} about getting it back.
          </span>
        </Notice>
      )}

      <section aria-labelledby="price-heading" className="grid gap-2 rounded-lg border p-4">
        <h3 id="price-heading" className="font-semibold">
          Price
        </h3>
        {booking.price.lines.length > 0 && (
          <ul className="grid gap-1 text-sm">
            {booking.price.lines.map((l, i) => (
              <li key={i} className="flex justify-between gap-3">
                <span>
                  {l.label}
                  {l.kind !== 'PRIVATE' ? ` × ${l.quantity}` : ''}
                  {l.collection === 'INCLUDED' ? ' (included)' : ''}
                  {l.collection === 'PAY_ON_DAY' ? ' (paid on the day)' : ''}
                </span>
                <span className="tabular-nums">{formatMoney(l.amount, booking.currency)}</span>
              </li>
            ))}
          </ul>
        )}
        <p className="flex justify-between gap-3 border-t pt-2 font-semibold">
          <span>Total</span>
          <span className="tabular-nums">
            {formatMoney(booking.price.totalAmount, booking.currency)}
          </span>
        </p>
        {deposit.kind === 'paid' && (
          <p className="flex justify-between gap-3 text-sm" data-testid="deposit-paid">
            <span>Deposit paid online</span>
            <span className="tabular-nums">{formatMoney(deposit.amount, booking.currency)}</span>
          </p>
        )}
        {depositAhead !== null && (
          <p className="flex justify-between gap-3 text-sm">
            <span>
              {laterDeposit !== null
                ? 'Deposit, paid online once approved'
                : 'Deposit, paid online'}
            </span>
            <span className="tabular-nums">{formatMoney(depositAhead, booking.currency)}</span>
          </p>
        )}
        {!cancelled && (
          <p className="flex justify-between gap-3 text-sm" data-testid="to-pay">
            <span>To pay on the day</span>
            <span className="tabular-nums">
              {formatMoney(
                depositAhead !== null
                  ? Math.max(0, booking.toPayAmount - depositAhead)
                  : booking.toPayAmount,
                booking.currency,
              )}
            </span>
          </p>
        )}
      </section>

      {embed ? (
        <Notice tone="info">
          <span>
            Keep your reference, {booking.reference}. With it and the phone number or email you
            booked with, you can{' '}
            <a href={findPath} {...newTab} className="font-medium underline">
              find this booking again
            </a>
            . To change or cancel, contact {booking.businessName}.
          </span>
        </Notice>
      ) : (
        <Notice tone="info">
          Keep this page&apos;s link: it shows your booking at any time. You can also find it with
          your reference and the phone number or email you booked with. To change or cancel,
          contact {booking.businessName}.
        </Notice>
      )}
      {!cancelled && <BookingPolicies profile={catalog.organization.profile} />}
      <BusinessContact
        businessName={catalog.organization.name}
        profile={catalog.organization.profile}
      />
    </div>
  );
}
