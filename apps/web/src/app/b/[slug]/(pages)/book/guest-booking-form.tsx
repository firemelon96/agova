'use client';

import type { ReactNode } from 'react';
import { depositFor, priceBooking } from '@agova/booking';
import {
  BOOKING_HOLD_MINUTES,
  emptyGuestBookingForm,
  guestBookingFormSchema,
  guestBookingResponseSchema,
  guestRequestFormSchema,
  REQUEST_REPLY_HOURS,
  type GuestBookingFormOutput,
  type GuestBookingFormValues,
  type PublicDeparture,
  type PublicService,
  departureKey,
} from '@agova/validation';
import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { FormField } from '@/components/form-field';
import { FormTextarea } from '@/components/form-textarea';
import { cn } from '@/lib/utils';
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
import type { PublicChannel } from '@/lib/public-paths';
import { safePayUrl } from '@/lib/payments';
import { formatMoney } from '@/lib/services';
import { groupTooLarge, partyTooLarge, type DepartureOffer } from '@/lib/public-availability';

interface GuestBookingFormProps {
  slug: string;
  businessName: string;
  currency: string;
  service: PublicService;
  departure: PublicDeparture;
  /** Shared, private, or both (ADR-0014 decision 6); at least one. */
  offer: Pick<DepartureOffer, 'shared' | 'private'>;
  /** The hosted page or the widget (ADR-0006). */
  channel: PublicChannel;
  /** Wide screens on the hosted page: the fields beside a card with the total and the button. */
  wide?: boolean;
  /** Shown above the fields, such as the business's booking policies. */
  before?: ReactNode;
}

function count(value: string | undefined): number {
  return value !== undefined && /^\d{1,3}$/.test(value.trim()) ? Number(value) : 0;
}

/**
 * The guest's booking form (ADR-0004 slice 2). The total is worked out as the guest types, with
 * the API's own rules (packages/booking); the API's price is the one saved. Paid on the day, or
 * for a service with a deposit (ADR-0005), the deposit on PayMongo's page and the rest on the day.
 * Shared or private among the ways the departure offers online (ADR-0014 decision 6): a private
 * trip always has a deposit, and holds the whole departure while the guest pays.
 */
export function GuestBookingForm({
  slug,
  businessName,
  currency,
  service,
  departure,
  offer,
  channel,
  wide = false,
  before,
}: GuestBookingFormProps) {
  const router = useRouter();
  // A request the business approves (ADR-0004 decision 3): nothing is paid when it is sent.
  const onRequest = service.confirmationMode === 'ON_REQUEST';
  const [error, setError] = useState<string | null>(null);
  // One key per booking this form makes: a retry after a lost response returns the same booking.
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const form = useForm<GuestBookingFormValues, unknown, GuestBookingFormOutput>({
    resolver: zodResolver(onRequest ? guestRequestFormSchema : guestBookingFormSchema),
    defaultValues: emptyGuestBookingForm(idempotencyKey, departureKey(departure), !offer.shared),
  });
  const pending = form.formState.isSubmitting;
  const values = useWatch({ control: form.control });
  const isPrivate = offer.private && (values.isPrivate ?? !offer.shared);
  const party = {
    adults: count(values.adults),
    children: count(values.children),
    infants: count(values.infants),
    isPrivate,
  };
  // A private-only tour takes guests of every age (ADR-0014 decision 2).
  const takesChildren = !service.joinerEnabled || service.childPrice !== null;
  const takesInfants = !service.joinerEnabled || service.infantPrice !== null;
  const quote = priceBooking(service, party);
  const deposit = quote.ok ? depositFor(quote.price.priceAmount, service.depositPercent) : null;
  const people = party.adults + party.children + party.infants;
  const seatsWarning = isPrivate
    ? groupTooLarge(departure, people)
    : partyTooLarge(departure, people);

  async function onSubmit(request: GuestBookingFormOutput) {
    setError(null);
    try {
      const res = await apiRequest(
        `/api/v1/public/organizations/${encodeURIComponent(slug)}/bookings`,
        'POST',
        // In the widget, PayMongo returns the guest to the widget's booking page (ADR-0006).
        { ...request, returnTo: channel },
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
      // In the widget, PayMongo cannot open inside the frame: the booking page offers it in a new
      // tab, from the guest's own click, so pop-up blockers let it through (ADR-0006 decision 5).
      if (payUrl && channel === 'page') {
        // PayMongo's hosted page: the seats are held while the guest pays there. The form's
        // history entry becomes the booking link first, so "back" from PayMongo shows the
        // booking (reference, hold, Pay deposit) rather than a new form that would book again.
        window.history.replaceState(null, '', link);
        window.location.assign(payUrl);
        return;
      }
      router.push(link);
    } catch {
      setError(API_NETWORK_ERROR);
    }
  }

  return (
    <form
      method="post"
      noValidate
      onSubmit={(e) => void form.handleSubmit(onSubmit)(e)}
      aria-busy={pending}
      aria-label={onRequest ? 'Request this trip' : 'Book this trip'}
      className={cn(
        'grid gap-6',
        wide && 'lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start lg:gap-x-10',
      )}
    >
      <div className="grid min-w-0 gap-6">
        {before}
        {offer.shared && offer.private && (
          <Controller
            control={form.control}
            name="isPrivate"
            render={({ field }) => (
              <FieldSet>
                <FieldLegend variant="label">How you travel</FieldLegend>
                <div className="grid gap-2 sm:grid-cols-2">
                  {[
                    {
                      value: false,
                      label: 'Shared',
                      hint: 'Join other guests on this departure.',
                    },
                    {
                      value: true,
                      label: 'Private',
                      hint:
                        service.privatePrice !== null
                          ? `Just your group, for ${formatMoney(service.privatePrice, currency)}.`
                          : 'Just your group.',
                    },
                  ].map((option) => (
                    <label
                      key={option.label}
                      className="flex cursor-pointer items-start gap-3 rounded-md border p-3 text-sm has-checked:border-primary has-checked:bg-accent/40 has-focus-visible:ring-[3px] has-focus-visible:ring-ring/50"
                    >
                      <input
                        type="radio"
                        name={field.name}
                        value={String(option.value)}
                        checked={field.value === option.value}
                        onChange={() => field.onChange(option.value)}
                        onBlur={field.onBlur}
                        className="mt-0.5 accent-primary"
                      />
                      <span className="grid gap-0.5">
                        <span className="font-medium">{option.label}</span>
                        <span className="text-muted-foreground">{option.hint}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </FieldSet>
            )}
          />
        )}

        <FieldSet>
          <FieldLegend variant="label">Who is coming</FieldLegend>
          <div className="grid grid-cols-3 gap-3">
            <FormField control={form.control} name="adults" label="Adults" inputMode="numeric" />
            {takesChildren && (
              <FormField
                control={form.control}
                name="children"
                label="Children"
                inputMode="numeric"
              />
            )}
            {takesInfants && (
              <FormField
                control={form.control}
                name="infants"
                label="Infants"
                inputMode="numeric"
              />
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            {isPrivate
              ? 'The whole departure is yours: one price for the group.'
              : 'Everyone aboard takes a seat, infants too.'}
          </p>
        </FieldSet>

        <FieldSet>
          <FieldLegend variant="label">Your details</FieldLegend>
          <FormField
            control={form.control}
            name="guestName"
            label="Name"
            autoComplete="name"
            required
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField
              control={form.control}
              name="guestPhone"
              label="Mobile number"
              type="tel"
              autoComplete="tel"
              required
              hint="The business may call or message you about your trip."
            />
            <FormField
              control={form.control}
              name="guestEmail"
              label="Email"
              type="email"
              autoComplete="email"
              required={onRequest}
              hint={onRequest ? `${businessName} answers your request by email.` : 'Optional.'}
            />
          </div>
          <FormTextarea
            control={form.control}
            name="notes"
            label="Notes for the business"
            hint="Optional, such as your hotel or dietary needs."
            rows={3}
          />
        </FieldSet>
      </div>

      {/* The trip page's price card, on the right on wide screens, with the button in it. */}
      <div
        className={cn(
          'grid gap-4',
          wide && 'lg:sticky lg:top-6 lg:rounded-xl lg:border lg:bg-card lg:p-5 lg:shadow-sm',
        )}
      >
        <section
          aria-labelledby="total-heading"
          className={cn('grid gap-2 rounded-lg border p-4', wide && 'lg:border-0 lg:p-0')}
        >
          <h3 id="total-heading" className="text-sm font-semibold">
            Total
          </h3>
          {!quote.ok ? (
            <p className="text-sm text-destructive-text">{quote.message}</p>
          ) : (
            <>
              <ul className="grid gap-1 text-sm" data-testid="price-lines">
                {quote.price.lines.map((l, i) => (
                  <li key={i} className="flex justify-between gap-3">
                    <span>
                      {l.label} × {l.quantity}
                      {l.collection === 'INCLUDED' ? ' (included)' : ''}
                      {l.collection === 'PAY_ON_DAY' ? ' (paid on the day)' : ''}
                    </span>
                    <span className="tabular-nums">{formatMoney(l.amount, currency)}</span>
                  </li>
                ))}
              </ul>
              <p className="flex justify-between gap-3 border-t pt-2 font-semibold">
                <span>Total</span>
                <span className="tabular-nums" data-testid="total">
                  {formatMoney(quote.price.totalAmount, currency)}
                </span>
              </p>
              {onRequest ? (
                <div
                  className="grid gap-1 text-xs text-muted-foreground"
                  data-testid="request-terms"
                >
                  <p>
                    Nothing to pay now. {businessName} answers your request within{' '}
                    {REQUEST_REPLY_HOURS} hours, or before the departure if sooner; your seats are
                    held until then.
                  </p>
                  {deposit !== null && (
                    <p>
                      If they approve, you pay a deposit of {formatMoney(deposit, currency)} online
                      to confirm, and {formatMoney(quote.price.totalAmount - deposit, currency)} on
                      the day.
                    </p>
                  )}
                </div>
              ) : deposit === null ? (
                <p className="text-xs text-muted-foreground">
                  Nothing to pay now: you pay the business on the day.
                </p>
              ) : (
                <>
                  <p className="flex justify-between gap-3 text-sm" data-testid="deposit-now">
                    <span>Deposit to pay now</span>
                    <span className="tabular-nums">{formatMoney(deposit, currency)}</span>
                  </p>
                  <p className="flex justify-between gap-3 text-sm">
                    <span>To pay on the day</span>
                    <span className="tabular-nums">
                      {formatMoney(quote.price.totalAmount - deposit, currency)}
                    </span>
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Next you pay the deposit on PayMongo&apos;s secure page (card, GCash, Maya or QR
                    Ph). {isPrivate ? 'The departure is' : 'Your seats are'} held for{' '}
                    {BOOKING_HOLD_MINUTES} minutes while you pay; the booking is confirmed once
                    PayMongo tells us the deposit is paid.
                  </p>
                </>
              )}
            </>
          )}
          {seatsWarning && <p className="text-sm text-warning-text">{seatsWarning}</p>}
        </section>

        {error && <Notice tone="error">{error}</Notice>}
        <div className="flex justify-end">
          <Button
            type="submit"
            size={wide ? 'lg' : 'default'}
            disabled={pending}
            className={cn(wide && 'lg:w-full')}
          >
            {pending
              ? 'Please wait…'
              : onRequest
                ? 'Send request'
                : deposit !== null
                  ? 'Book and pay deposit'
                  : 'Book now'}
          </Button>
        </div>
      </div>
    </form>
  );
}
