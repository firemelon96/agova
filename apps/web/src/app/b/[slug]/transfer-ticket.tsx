import type { BookingPrice, PublicDeparture, PublicService } from '@agova/validation';
import type { ReactNode } from 'react';
import { arrivalTime, formatLocalDate } from '@/lib/departures';
import { formatDuration, formatMoney } from '@/lib/services';
import { cn } from '@/lib/utils';

/** The transfer pages' large words and times: the website's heading font, or Kumpas's. */
export const ticketDisplay = '[font-family:var(--site-heading,var(--font-display))] tracking-tight';

/**
 * The trip as a ticket (boards TransferGuestDesktop and TransferBookWebsite): the route with its
 * times, then what to pay now and on the day. `children` is the button and the line under it.
 */
export function TransferTicket({
  service,
  currency,
  trip,
  who,
  price,
  deposit,
  className,
  children,
}: {
  service: Pick<
    PublicService,
    'routeFrom' | 'routeTo' | 'durationMinutes' | 'depositPercent' | 'confirmationMode'
  >;
  currency: string;
  /** Null until a trip is chosen. */
  trip: Pick<PublicDeparture, 'localDate' | 'localTime'> | null;
  /** "2 adults", or the whole vehicle and its people. */
  who: string;
  /** Null when the group cannot be priced. */
  price: BookingPrice | null;
  /** Null: everything is paid on the day. */
  deposit: number | null;
  className?: string;
  children: ReactNode;
}) {
  const onRequest = service.confirmationMode === 'ON_REQUEST';
  return (
    <aside
      aria-label="Your trip"
      className={cn(
        'overflow-hidden rounded-2xl bg-slate-900 text-white [--on-ticket:color-mix(in_oklab,var(--primary)_45%,white)]',
        className,
      )}
      data-testid="ticket"
    >
      <div className="grid gap-4 p-6">
        <p className="font-semibold text-[var(--on-ticket)]">
          {trip ? formatLocalDate(trip.localDate) : 'Choose a trip'}
        </p>
        <div>
          <TicketStop time={trip?.localTime ?? null} place={service.routeFrom} line>
            Picked up at your hotel or address
          </TicketStop>
          <TicketStop
            time={trip ? arrivalTime(trip.localTime, service.durationMinutes) : null}
            place={service.routeTo}
          >
            About {formatDuration(service.durationMinutes)}
          </TicketStop>
        </div>
      </div>
      <div className="relative mx-3 border-t-2 border-dashed border-slate-400" aria-hidden>
        <span className="absolute -top-3 -left-6 size-6 rounded-full bg-background" />
        <span className="absolute -top-3 -right-6 size-6 rounded-full bg-background" />
      </div>
      <div className="grid gap-2.5 p-6">
        {price && (
          <>
            <TicketRow label={who} amount={formatMoney(price.priceAmount, currency)} />
            {price.lines
              .filter((l) => l.kind === 'FEE' && l.collection === 'PAY_ON_DAY')
              .map((l, i) => (
                <TicketRow key={i} label={l.label} amount={formatMoney(l.amount, currency)} />
              ))}
            {price.payOnDayAmount > 0 && deposit !== null && (
              <TicketRow label="Total" amount={formatMoney(price.totalAmount, currency)} />
            )}
            {deposit !== null && (
              <TicketRow
                label="Pay on the day"
                amount={formatMoney(price.totalAmount - deposit, currency)}
              />
            )}
            <p className="mb-1 flex items-baseline justify-between gap-4">
              <span className="font-semibold">
                {deposit === null
                  ? 'Pay on the day'
                  : `${onRequest ? 'Pay once approved' : 'Pay now'} (${service.depositPercent}%)`}
              </span>
              <span
                className={cn('text-3xl font-bold tabular-nums', ticketDisplay)}
                data-testid="pay-now"
              >
                {formatMoney(deposit ?? price.totalAmount, currency)}
              </span>
            </p>
          </>
        )}
        {children}
      </div>
    </aside>
  );
}

function TicketStop({
  time,
  place,
  line = false,
  children,
}: {
  time: string | null;
  place: string | null;
  /** The dashed line down to the next stop. */
  line?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="flex gap-3">
      <span className={cn('w-14 shrink-0 text-xl leading-7 font-bold tabular-nums', ticketDisplay)}>
        {time ?? '–'}
      </span>
      <span aria-hidden="true" className="flex w-4 shrink-0 flex-col items-center pt-1.5">
        <span
          className={cn(
            'size-4 shrink-0 rounded-full border-4 border-[var(--on-ticket)]',
            !line && 'bg-[var(--on-ticket)]',
          )}
        />
        {line && <span className="my-1 w-0 flex-1 border-l-[3px] border-dashed border-slate-400" />}
      </span>
      <p className={cn('min-w-0', line && 'pb-4')}>
        <span className={cn('block text-xl leading-7 font-bold break-words', ticketDisplay)}>
          {place}
        </span>
        <span className="text-sm text-slate-300">{children}</span>
      </p>
    </div>
  );
}

function TicketRow({ label, amount }: { label: string; amount: string }) {
  return (
    <p className="flex justify-between gap-4">
      <span className="min-w-0 break-words text-slate-300">{label}</span>
      <span className="shrink-0 tabular-nums">{amount}</span>
    </p>
  );
}
