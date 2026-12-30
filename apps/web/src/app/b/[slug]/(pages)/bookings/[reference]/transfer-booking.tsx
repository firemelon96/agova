import type { GuestBooking, PublicCatalogResponse } from '@agova/validation';
import { MapPin, Phone, Wallet } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { arrivalTime, formatLocalDate } from '@/lib/departures';
import { priceLineLabel, type GuestBookingStatus } from '@/lib/guest-booking';
import type { DepositState } from '@/lib/payments';
import { groupLine, transferGroupQuery } from '@/lib/public-transfer';
import { formatMoney } from '@/lib/services';
import { cn } from '@/lib/utils';
import { ticketDisplay } from '../../../transfer-ticket';
import { Van } from '../../services/[serviceId]/transfer-road';

const BADGE = {
  success: 'success',
  warning: 'warning',
  info: 'info',
  danger: 'danger',
  neutral: 'secondary',
} as const;

/**
 * A transfer's booking as a ticket (boards TransferBookedWebsite and TransferBookedPhone): the
 * times and places, what is paid and what is left, then what to do before the ride and the way
 * back. A booking not confirmed yet says what it waits for first; an ended one has a grey ticket.
 */
export function TransferBooking({
  booking,
  status,
  deposit,
  depositAhead,
  wide,
  note,
  pay,
  profile,
  wayBack,
}: {
  booking: GuestBooking;
  status: GuestBookingStatus;
  deposit: DepositState;
  /** A deposit still to pay, now or once the request is approved. */
  depositAhead: number | null;
  /** The hosted page; the widget keeps one column. */
  wide: boolean;
  /** More words after the status line. */
  note: string;
  /** The deposit's button, while it can be paid. */
  pay: ReactNode;
  profile: PublicCatalogResponse['organization']['profile'];
  /** The page of the transfer the other way; null when there is none to offer. */
  wayBack: string | null;
}) {
  const money = (amount: number) => formatMoney(amount, booking.currency);
  const group = {
    adults: booking.adults,
    children: booking.children,
    infants: booking.infants,
    whole: booking.isPrivate,
  };
  const ended = booking.status !== 'PENDING' && booking.status !== 'CONFIRMED';
  const confirmed = booking.status === 'CONFIRMED';
  const left = Math.max(0, booking.toPayAmount - (depositAhead ?? 0));
  const facts = [
    { label: 'Booking', value: booking.reference, id: 'reference' },
    { label: booking.isPrivate ? 'Group' : 'Seats', value: groupLine(group), id: 'group' },
    ...(deposit.kind === 'paid'
      ? [{ label: 'Deposit paid', value: money(deposit.amount), id: 'deposit-paid' }]
      : depositAhead !== null
        ? [
            {
              label:
                status.state === 'request-waiting' ? 'Deposit once approved' : 'Deposit to pay',
              value: money(depositAhead),
              id: 'deposit-ahead',
            },
          ]
        : [{ label: 'Total', value: money(booking.price.totalAmount), id: 'price-total' }]),
    ...(ended ? [] : [{ label: 'Pay on the day', value: money(left), id: 'to-pay' }]),
  ];
  const { lines } = booking.price;
  return (
    <>
      <section
        aria-labelledby="booking-heading"
        className="-mx-4 grid grid-cols-[minmax(0,1fr)] gap-6 bg-[var(--site-tint,var(--color-accent))] px-4 py-8 sm:mx-0 sm:rounded-2xl sm:p-10"
        data-state={status.state}
        data-testid="booking-status-card"
      >
        <div className="grid justify-items-start gap-2.5">
          <Badge variant={BADGE[status.tone]} data-testid="booking-status">
            {status.badge}
          </Badge>
          <h2
            id="booking-heading"
            className={cn(
              'max-w-full text-3xl leading-tight font-bold text-balance break-words',
              wide && 'sm:text-5xl',
              ticketDisplay,
            )}
          >
            {status.heading}
          </h2>
          <p className="max-w-3xl text-foreground/80 sm:text-lg" data-testid={status.state}>
            {status.line}
            {note}
          </p>
          <div className="mt-1 w-full max-w-sm empty:hidden">{pay}</div>
        </div>

        <article
          aria-label="Your ticket"
          className={cn(
            'overflow-hidden rounded-2xl text-white [--on-ticket:color-mix(in_oklab,var(--primary)_45%,white)]',
            ended ? 'bg-slate-600' : 'bg-slate-900',
          )}
          data-testid="ticket"
        >
          <div className="grid gap-5 p-5 sm:p-8">
            <p className={cn('font-semibold', !ended && 'text-[var(--on-ticket)]')}>
              {formatLocalDate(booking.localDate)}
            </p>
            <div className="flex items-start gap-2 sm:gap-8">
              <TicketEnd
                time={booking.localTime}
                town={booking.routeFrom}
                place={booking.pickupPlace}
                testId="pickup"
              />
              <div
                aria-hidden="true"
                className="relative mt-1 h-10 w-16 shrink-0 border-b-[3px] border-dashed border-white sm:h-18 sm:w-44"
              >
                <svg
                  viewBox="0 0 160 80"
                  className="absolute inset-x-0 bottom-0.5 mx-auto w-14 sm:w-28"
                >
                  <Van at={[0, 0]} scale={1} still />
                </svg>
              </div>
              <TicketEnd
                about
                time={
                  booking.travelMinutes === null
                    ? null
                    : arrivalTime(booking.localTime, booking.travelMinutes)
                }
                town={booking.routeTo}
                place={booking.dropoffPlace}
                testId="dropoff"
              />
            </div>
          </div>
          <div
            className="relative mx-4 border-t-2 border-dashed border-slate-400"
            aria-hidden="true"
          >
            <span className="absolute -top-3.5 -left-7.5 size-7 rounded-full bg-[var(--site-tint,var(--color-accent))]" />
            <span className="absolute -top-3.5 -right-7.5 size-7 rounded-full bg-[var(--site-tint,var(--color-accent))]" />
          </div>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-4 p-5 sm:grid-cols-4 sm:px-8 sm:py-7">
            {facts.map((fact) => (
              <div key={fact.id} className="min-w-0">
                <dt className="text-sm text-slate-300">{fact.label}</dt>
                <dd className="font-semibold break-words tabular-nums" data-testid={fact.id}>
                  {fact.value}
                </dd>
              </div>
            ))}
          </dl>
        </article>
      </section>

      <div
        className={cn(
          'grid min-w-0 grid-cols-[minmax(0,1fr)] gap-8 empty:hidden',
          wide && 'lg:grid-cols-[minmax(0,1fr)_25rem] lg:items-start lg:gap-x-14',
        )}
      >
        <div className="grid min-w-0 gap-8 empty:hidden">
          {confirmed && (
            <section aria-labelledby="before-heading" className="grid gap-4">
              <h3
                id="before-heading"
                className={cn('text-2xl font-bold sm:text-3xl', ticketDisplay)}
              >
                Before you ride
              </h3>
              <ol className="grid gap-4" data-testid="before-you-ride">
                <Todo icon={Phone} title="We tell you the pick-up time">
                  By call or text to {booking.guest.phone}.
                </Todo>
                <Todo icon={MapPin} title="Wait at your pick-up place">
                  {[booking.pickupPlace, booking.routeFrom].filter(Boolean).join(', ')}. Give the
                  driver your name, {booking.guest.name}, and show this ticket.
                </Todo>
                {left > 0 && (
                  <Todo
                    icon={Wallet}
                    title={
                      deposit.kind === 'paid' ? `Pay the ${money(left)} left` : `Pay ${money(left)}`
                    }
                  >
                    On the day, to {booking.businessName}.
                  </Todo>
                )}
              </ol>
            </section>
          )}
          {/* One line of price is on the ticket already. */}
          {lines.length > 1 && (
            <section aria-labelledby="price-heading" className="grid gap-3">
              <h3 id="price-heading" className="text-lg font-semibold">
                Price
              </h3>
              <ul className="grid max-w-md gap-2 text-sm" data-testid="price-lines">
                {lines.map((l, i) => (
                  <li key={i} className="flex justify-between gap-3">
                    <span className="min-w-0 break-words">
                      {priceLineLabel(l.label, true)}
                      {l.kind === 'PRIVATE' ? '' : ` × ${l.quantity}`}
                      {l.collection === 'INCLUDED' ? ' (included)' : ''}
                      {l.collection === 'PAY_ON_DAY' ? ' (paid on the day)' : ''}
                    </span>
                    <span className="tabular-nums">{money(l.amount)}</span>
                  </li>
                ))}
                <li className="flex justify-between gap-3 border-t pt-2 font-semibold">
                  <span>Total</span>
                  <span className="tabular-nums">{money(booking.price.totalAmount)}</span>
                </li>
              </ul>
            </section>
          )}
          {!ended && (profile.whatToBring || profile.cancellationPolicy) && (
            <div className="grid gap-3 text-sm break-words whitespace-pre-line text-muted-foreground">
              {profile.whatToBring && (
                <p>
                  <span className="font-medium text-foreground">What to bring: </span>
                  {profile.whatToBring}
                </p>
              )}
              {profile.cancellationPolicy && <p>{profile.cancellationPolicy}</p>}
            </div>
          )}
        </div>
        {confirmed && wayBack !== null && (
          <section
            aria-labelledby="back-heading"
            className="grid gap-3 rounded-2xl border-2 border-slate-900 p-6"
          >
            <h3 id="back-heading" className={cn('text-2xl font-bold break-words', ticketDisplay)}>
              Coming back to {booking.routeFrom}?
            </h3>
            <p className="text-muted-foreground">
              The trip back is its own booking. We’ll swap the route for you.
            </p>
            <Button asChild size="lg" className="h-12 text-base">
              <Link
                href={`${wayBack}?${new URLSearchParams({
                  date: booking.localDate,
                  ...transferGroupQuery(group),
                })}`}
              >
                Book the way back
              </Link>
            </Button>
          </section>
        )}
      </div>
    </>
  );
}

function TicketEnd({
  time,
  town,
  place,
  testId,
  about = false,
}: {
  time: string | null;
  town: string | null;
  /** The guest's own words, shown as text; one that reads like a web address comes hidden. */
  place: string | null;
  testId: string;
  /** The arrival: an estimate, on the right. */
  about?: boolean;
}) {
  return (
    <div className={cn('min-w-0 flex-1 basis-0', about && 'text-right')}>
      <p className={cn('text-3xl leading-tight font-bold tabular-nums sm:text-5xl', ticketDisplay)}>
        {about && <span className="sr-only">About </span>}
        {time ?? '–'}
      </p>
      <p className="mt-1 font-semibold break-words sm:text-xl">{town}</p>
      {place && (
        <p className="text-sm break-words text-slate-300 sm:text-base" data-testid={testId}>
          {place}
        </p>
      )}
    </div>
  );
}

function Todo({
  icon: Icon,
  title,
  children,
}: {
  icon: typeof Phone;
  title: string;
  children: ReactNode;
}) {
  return (
    <li className="flex gap-3.5">
      <Icon aria-hidden="true" className="mt-0.5 size-6 shrink-0 text-primary" />
      <span className="min-w-0">
        <span className="block font-semibold">{title}</span>
        <span className="break-words text-muted-foreground">{children}</span>
      </span>
    </li>
  );
}
