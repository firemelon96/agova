'use client';

import { depositFor } from '@agova/booking';
import {
  BOOKING_HOLD_MINUTES,
  guestBookingResponseSchema,
  guestRentalFormSchema,
  type GuestRentalBookingRequest,
  type GuestRentalFormOutput,
  type GuestRentalFormValues,
  type PublicRental,
} from '@agova/validation';
import { zodResolver } from '@hookform/resolvers/zod';
import { Lock } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { useForm } from 'react-hook-form';
import { FormField } from '@/components/form-field';
import { FormTextarea } from '@/components/form-textarea';
import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import { FieldLegend, FieldSet } from '@/components/ui/field';
import {
  API_GENERIC_ERROR,
  API_NETWORK_ERROR,
  apiErrorMessage,
  apiRequest,
} from '@/lib/api-client';
import { bookingLinkPath } from '@/lib/booking-link';
import { safePayUrl } from '@/lib/payments';
import type { PublicChannel } from '@/lib/public-paths';
import { pickPrice, type CompleteRentalPick } from '@/lib/public-rental';
import { formatMoney } from '@/lib/services';
import { cn } from '@/lib/utils';

interface GuestRentalFormProps {
  slug: string;
  businessName: string;
  currency: string;
  rental: PublicRental;
  pick: CompleteRentalPick;
  channel: PublicChannel;
  /** Wide screens on the hosted page: the fields beside the summary and the price. */
  wide: boolean;
  summary: ReactNode;
  /** Shown under the fields, such as "Before you book". */
  after: ReactNode;
}

/**
 * Who is renting, then the deposit (RentalBook board). The price shown uses the API's own rules;
 * the API's price is the one saved. Paying works as for a trip (ADR-0005, ADR-0006).
 */
export function GuestRentalForm({
  slug,
  businessName,
  currency,
  rental,
  pick,
  channel,
  wide,
  summary,
  after,
}: GuestRentalFormProps) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  // One key per booking this form makes: a retry after a lost response returns the same booking.
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const form = useForm<GuestRentalFormValues, unknown, GuestRentalFormOutput>({
    resolver: zodResolver(guestRentalFormSchema),
    defaultValues: { guestName: '', guestPhone: '', guestEmail: '', notes: '' },
  });
  const pending = form.formState.isSubmitting;
  const quote = pickPrice(rental, pick);
  const deposit = quote.ok ? depositFor(quote.price.priceAmount, rental.depositPercent) : null;

  async function onSubmit(details: GuestRentalFormOutput) {
    setError(null);
    const request: GuestRentalBookingRequest = {
      idempotencyKey,
      serviceId: rental.id,
      date: pick.date,
      startTime: pick.startTime,
      unit: pick.unit,
      length: pick.length,
      count: pick.count,
      guests: pick.guests,
      ...details,
      // In the widget, PayMongo returns the guest to the widget's booking page (ADR-0006).
      returnTo: channel,
    };
    try {
      const res = await apiRequest(
        `/api/v1/public/organizations/${encodeURIComponent(slug)}/bookings/rentals`,
        'POST',
        request,
      );
      if (!res.ok) {
        setError(await apiErrorMessage(res));
        return;
      }
      const parsed = guestBookingResponseSchema.safeParse(await res.json());
      if (!parsed.success) {
        setError(API_GENERIC_ERROR);
        return;
      }
      const link = bookingLinkPath(slug, parsed.data.booking.reference, parsed.data.token, channel);
      const payUrl = safePayUrl(parsed.data.booking.deposit?.payUrl);
      // As the trip form: the hosted page goes to PayMongo, with "back" leading to the booking;
      // the widget's booking page offers it in a new tab (ADR-0006 decision 5).
      if (payUrl && channel === 'page') {
        window.history.replaceState(null, '', link);
        window.location.assign(payUrl);
        return;
      }
      router.push(link);
    } catch {
      setError(API_NETWORK_ERROR);
    }
  }

  const card = 'min-w-0 rounded-xl border bg-card p-4 text-card-foreground sm:p-5';
  return (
    <form
      method="post"
      noValidate
      onSubmit={(e) => void form.handleSubmit(onSubmit)(e)}
      aria-busy={pending}
      aria-label="Book this rental"
      className={cn(
        'grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6',
        wide &&
          'lg:grid-cols-[minmax(0,1fr)_22.5rem] lg:grid-rows-[auto_1fr] lg:items-start lg:gap-x-10',
      )}
    >
      <section
        aria-label="Your rental"
        className={cn(card, wide && 'lg:col-start-2 lg:row-start-1')}
      >
        {summary}
      </section>

      <div
        className={cn('grid min-w-0 gap-6', wide && 'lg:col-start-1 lg:row-span-2 lg:row-start-1')}
      >
        <FieldSet className="gap-4">
          <FieldLegend className="font-semibold tracking-tight data-[variant=legend]:text-lg">
            Your details
          </FieldLegend>
          <FormField
            control={form.control}
            name="guestName"
            label="Name"
            autoComplete="name"
            required
          />
          <FormField
            control={form.control}
            name="guestPhone"
            label="Mobile number"
            type="tel"
            autoComplete="tel"
            required
            hint={`${businessName} may call or message you about your rental.`}
          />
          <FormField
            control={form.control}
            name="guestEmail"
            label="Email (optional)"
            type="email"
            autoComplete="email"
            hint="We send your booking here."
          />
          <FormTextarea
            control={form.control}
            name="notes"
            label={`Notes for ${businessName} (optional)`}
            rows={2}
          />
        </FieldSet>
        {rental.heldAtPickup && (
          <div
            className="rounded-lg border border-warning/60 bg-warning-subtle p-3 text-sm break-words text-warning-text"
            data-testid="held-at-pickup"
          >
            <p>
              <span className="font-semibold">Held at pick-up: </span>
              {rental.heldAtPickup}
            </p>
            <p>This is not part of the price.</p>
          </div>
        )}
        {after}
      </div>

      <div className={cn('grid min-w-0 gap-4', wide && 'lg:col-start-2 lg:row-start-2')}>
        <section aria-label="Price" className={cn(card, 'grid gap-2 text-sm')}>
          {quote.ok ? (
            <>
              {quote.price.lines.map((line) => (
                <p key={line.label} className="flex justify-between gap-3">
                  <span>{line.label}</span>
                  <span className="tabular-nums">{formatMoney(line.amount, currency)}</span>
                </p>
              ))}
              <p className="flex justify-between gap-3 border-t pt-2 text-base font-bold">
                <span>Total</span>
                <span className="tabular-nums" data-testid="total">
                  {formatMoney(quote.price.totalAmount, currency)}
                </span>
              </p>
              {deposit === null ? (
                <p className="text-xs text-muted-foreground">
                  Nothing to pay now: you pay {businessName} on the day.
                </p>
              ) : (
                <>
                  <p className="flex justify-between gap-3" data-testid="deposit-now">
                    <span>Deposit to pay now</span>
                    <span className="tabular-nums">{formatMoney(deposit, currency)}</span>
                  </p>
                  <p className="flex justify-between gap-3">
                    <span>To pay on the day</span>
                    <span className="tabular-nums">
                      {formatMoney(quote.price.totalAmount - deposit, currency)}
                    </span>
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Next you pay the deposit on PayMongo&apos;s secure page. Your{' '}
                    {pick.count === 1 ? 'item is' : 'items are'} held for {BOOKING_HOLD_MINUTES}{' '}
                    minutes while you pay; the booking is confirmed once the deposit is paid.
                  </p>
                </>
              )}
            </>
          ) : (
            <p className="text-destructive-text">{quote.message}</p>
          )}
        </section>
        {error && <Notice tone="error">{error}</Notice>}
        <Button type="submit" size="lg" disabled={pending || !quote.ok} className="w-full">
          {deposit !== null && <Lock aria-hidden="true" />}
          {pending ? 'Please wait…' : deposit !== null ? 'Book and pay deposit' : 'Book now'}
        </Button>
      </div>
    </form>
  );
}
