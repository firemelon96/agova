'use client';

import { depositFor, priceBooking } from '@agova/booking';
import {
  BOOKING_HOLD_MINUTES,
  departureKey,
  emptyGuestBookingForm,
  guestBookingFormSchema,
  guestRequestFormSchema,
  REQUEST_REPLY_HOURS,
  withDepartureKind,
  type GuestBookingFormOutput,
  type GuestBookingFormValues,
  type PublicDeparture,
  type PublicService,
} from '@agova/validation';
import { zodResolver } from '@hookform/resolvers/zod';
import { Lock } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import { useForm } from 'react-hook-form';
import { FormField } from '@/components/form-field';
import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import { arrivalTime } from '@/lib/departures';
import type { PublicChannel } from '@/lib/public-paths';
import { groupLine, type TransferGroup } from '@/lib/public-transfer';
import { formatMoney } from '@/lib/services';
import { cn } from '@/lib/utils';
import { TransferTicket, ticketDisplay } from '../../transfer-ticket';
import { useGuestBooking } from './use-guest-booking';

const input = 'h-12 text-base md:text-base';

/**
 * The booking form of a transfer (boards TransferBookWebsite and TransferBook): it follows the
 * route, from the pick-up to the drop-off, then asks who to look for. Who is going and how was
 * chosen on the transfer's page. The price shown uses the API's own rules; the API's is saved.
 */
export function GuestTransferForm({
  slug,
  businessName,
  currency,
  service,
  departure,
  group,
  channel,
  wide,
  after,
}: {
  slug: string;
  businessName: string;
  currency: string;
  service: PublicService;
  departure: PublicDeparture;
  group: TransferGroup;
  channel: PublicChannel;
  /** Wide screens on the hosted page: the fields beside the ticket. */
  wide: boolean;
  /** Shown under the fields, such as "Before you book". */
  after: ReactNode;
}) {
  // A request the business approves (ADR-0004 decision 3): nothing is paid when it is sent.
  const onRequest = service.confirmationMode === 'ON_REQUEST';
  const { error, submit } = useGuestBooking(slug, channel);
  // One key per booking this form makes: a retry after a lost response returns the same booking.
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const form = useForm<GuestBookingFormValues, unknown, GuestBookingFormOutput>({
    resolver: zodResolver(onRequest ? guestRequestFormSchema : guestBookingFormSchema),
    defaultValues: {
      ...emptyGuestBookingForm(idempotencyKey, departureKey(departure), group.whole, true),
      adults: String(group.adults),
      children: String(group.children),
      infants: String(group.infants),
    },
  });
  const pending = form.formState.isSubmitting;
  const quote = priceBooking(withDepartureKind(service), {
    adults: group.adults,
    children: group.children,
    infants: group.infants,
    isPrivate: group.whole,
  });
  const price = quote.ok ? quote.price : null;
  const deposit = price ? depositFor(price.priceAmount, service.depositPercent) : null;

  return (
    <form
      method="post"
      noValidate
      onSubmit={(e) => void form.handleSubmit(submit)(e)}
      aria-busy={pending}
      aria-label={onRequest ? 'Request this transfer' : 'Book this transfer'}
      className={cn(
        'grid min-w-0 grid-cols-[minmax(0,1fr)] gap-10',
        wide && 'lg:grid-cols-[minmax(0,1fr)_21.5rem] lg:items-start lg:gap-x-16',
      )}
    >
      <div className="min-w-0">
        <h2
          className={cn(
            'text-3xl leading-tight font-bold text-balance',
            wide && 'lg:text-[2.75rem]',
            ticketDisplay,
          )}
        >
          Where do we pick you up?
        </h2>
        <div className="mt-7">
          <Stop
            title={service.routeFrom ? `Pick up in ${service.routeFrom}` : 'Pick up'}
            when={`Leaves ${departure.localTime}`}
            road
          >
            <FormField
              control={form.control}
              name="pickupPlace"
              label="Hotel or address"
              autoComplete="off"
              required
              className={input}
              hint="We’ll tell you the pick-up time."
            />
          </Stop>
          <Stop
            title={service.routeTo ? `Drop off in ${service.routeTo}` : 'Drop off'}
            when={`About ${arrivalTime(departure.localTime, service.durationMinutes)}`}
          >
            <FormField
              control={form.control}
              name="dropoffPlace"
              label="Hotel or address (optional)"
              autoComplete="off"
              className={input}
            />
          </Stop>
        </div>

        <section aria-labelledby="who-heading" className="mt-10 grid gap-5 border-t pt-8">
          <h3 id="who-heading" className={cn('text-2xl font-bold sm:text-3xl', ticketDisplay)}>
            Who do we look for?
          </h3>
          <div className="grid items-start gap-5 sm:grid-cols-2">
            <FormField
              control={form.control}
              name="guestName"
              label="Name"
              autoComplete="name"
              required
              className={input}
            />
            <FormField
              control={form.control}
              name="guestPhone"
              label="Mobile number"
              type="tel"
              autoComplete="tel"
              required
              className={input}
              hint="We call or text this about your pick-up."
            />
            <FormField
              control={form.control}
              name="guestEmail"
              label={onRequest ? 'Email' : 'Email (optional)'}
              type="email"
              autoComplete="email"
              required={onRequest}
              className={input}
              hint={onRequest ? 'We answer your request by email.' : 'We send your booking here.'}
            />
            <FormField
              control={form.control}
              name="notes"
              label="Bags or anything else (optional)"
              autoComplete="off"
              className={input}
            />
          </div>
        </section>
        <div className="mt-8 empty:hidden">{after}</div>
      </div>

      <TransferTicket
        service={service}
        currency={currency}
        trip={departure}
        who={groupLine(group)}
        price={price}
        deposit={deposit}
        className={cn(wide && 'lg:sticky lg:top-6')}
      >
        {!quote.ok && <Notice tone="error">{quote.message}</Notice>}
        {error && <Notice tone="error">{error}</Notice>}
        <Button
          type="submit"
          size="lg"
          disabled={pending || !quote.ok}
          className="h-12 w-full text-base"
        >
          {!onRequest && deposit !== null && <Lock aria-hidden="true" />}
          {pending
            ? 'Please wait…'
            : onRequest
              ? 'Send request'
              : deposit !== null
                ? `Pay ${formatMoney(deposit, currency)}`
                : 'Book now'}
        </Button>
        <p className="text-sm text-slate-300" data-testid="pay-terms">
          {onRequest
            ? `Nothing to pay now. ${businessName} answers within ${REQUEST_REPLY_HOURS} hours, or before the trip leaves if sooner. We hold your seats until then.`
            : deposit === null
              ? `Nothing to pay now: you pay ${businessName} on the day.`
              : `We hold ${group.whole ? 'the vehicle' : 'your seats'} for ${BOOKING_HOLD_MINUTES} minutes while you pay. You pay on PayMongo’s secure page.`}
        </p>
      </TransferTicket>
    </form>
  );
}

/** One end of the route, with the road on to the next. */
function Stop({
  title,
  when,
  road = false,
  children,
}: {
  title: string;
  when: string;
  road?: boolean;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id} className="flex gap-4 sm:gap-6">
      <span aria-hidden="true" className="flex w-7 shrink-0 flex-col items-center">
        <span className="size-7 shrink-0 rounded-full border-[7px] border-slate-900 bg-primary" />
        {road && (
          <span className="-my-0.5 flex w-3.5 flex-1 justify-center bg-slate-900">
            <span className="border-l-2 border-dashed border-white" />
          </span>
        )}
      </span>
      <div className={cn('min-w-0 flex-1', road && 'pb-9')}>
        <div className="mb-3.5 flex flex-wrap items-baseline justify-between gap-x-4">
          <h3 id={id} className={cn('text-2xl leading-tight font-bold break-words', ticketDisplay)}>
            {title}
          </h3>
          <span className="text-muted-foreground">{when}</span>
        </div>
        {children}
      </div>
    </div>
  );
}
