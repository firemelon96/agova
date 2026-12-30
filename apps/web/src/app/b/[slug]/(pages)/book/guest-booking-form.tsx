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
  privateTierFor,
  withDepartureKind,
} from '@agova/validation';
import { zodResolver } from '@hookform/resolvers/zod';
import { Lock, Minus, Plus } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Controller, useForm, useWatch, type Control } from 'react-hook-form';
import { FormField } from '@/components/form-field';
import { FormTextarea } from '@/components/form-textarea';
import { cn } from '@/lib/utils';
import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import { FieldError, FieldLegend, FieldSet } from '@/components/ui/field';
import {
  API_GENERIC_ERROR,
  API_NETWORK_ERROR,
  apiErrorMessage,
  apiRequest,
} from '@/lib/api-client';
import { bookingLinkPath } from '@/lib/booking-link';
import type { PublicChannel } from '@/lib/public-paths';
import { safePayUrl } from '@/lib/payments';
import { formatMoney, privateTierLabel } from '@/lib/services';
import {
  partyLimit,
  partyRows,
  priceLineLabel,
  seatsLine,
  type PartyRow,
} from '@/lib/guest-booking';
import { groupTooLarge, partyTooLarge, type DepartureOffer } from '@/lib/public-availability';
import type { TransferGroup } from '@/lib/public-transfer';

interface GuestBookingFormProps {
  slug: string;
  businessName: string;
  currency: string;
  service: PublicService;
  departure: PublicDeparture;
  /** Shared, private, or both (ADR-0014 decision 6); at least one. */
  offer: Pick<DepartureOffer, 'shared' | 'private'>;
  /** Who is going and how, as chosen on a transfer's page; null when not asked yet. */
  group?: TransferGroup | null;
  /** The hosted page or the widget (ADR-0006). */
  channel: PublicChannel;
  /** Wide screens on the hosted page: the fields beside a card with the total and the button. */
  wide?: boolean;
  /** The top of the summary card: the trip, its date and time. */
  tripCard?: ReactNode;
  /** Shown under the fields, such as "Before you book". */
  after?: ReactNode;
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
  group = null,
  channel,
  wide = false,
  tripCard,
  after,
}: GuestBookingFormProps) {
  const router = useRouter();
  // A request the business approves (ADR-0004 decision 3): nothing is paid when it is sent.
  const onRequest = service.confirmationMode === 'ON_REQUEST';
  // A transfer (ADR-0020): shared seats or the whole vehicle, and where to pick the guest up.
  const transfer = service.kind === 'TRANSFER';
  const [error, setError] = useState<string | null>(null);
  // One key per booking this form makes: a retry after a lost response returns the same booking.
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const form = useForm<GuestBookingFormValues, unknown, GuestBookingFormOutput>({
    resolver: zodResolver(onRequest ? guestRequestFormSchema : guestBookingFormSchema),
    defaultValues: {
      ...emptyGuestBookingForm(
        idempotencyKey,
        departureKey(departure),
        !offer.shared || (offer.private && group?.whole === true),
        transfer,
      ),
      ...(group && {
        adults: String(group.adults),
        children: String(group.children),
        infants: String(group.infants),
      }),
    },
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
  const rows = partyRows(service, currency, isPrivate);
  const limit = partyLimit(departure, isPrivate);
  const quote = priceBooking(withDepartureKind(service), party);
  // With rates by group size, the rate this group would pay; adults and children count.
  const tier = privateTierFor(service.privateTiers, party.adults + party.children);
  const privateLabel =
    service.privatePrice !== null
      ? formatMoney(service.privatePrice, currency)
      : tier
        ? formatMoney(tier.amount, currency)
        : null;
  const deposit = quote.ok ? depositFor(quote.price.priceAmount, service.depositPercent) : null;
  const people = party.adults + party.children + party.infants;
  const seatsWarning = isPrivate
    ? groupTooLarge(departure, people, transfer)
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

  const card = 'min-w-0 rounded-xl border bg-card p-5 text-card-foreground sm:p-6';
  const legend = 'font-semibold tracking-tight data-[variant=legend]:text-lg';
  const choice =
    'flex cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm has-checked:border-primary has-checked:bg-accent/40 has-focus-visible:ring-[3px] has-focus-visible:ring-ring/50';
  // A transfer offering both asks how the group travels first, as its own section.
  const travelChoice = transfer && offer.shared && offer.private;
  // Numbered from this list, not counted while rendering: Controllers render after the rest.
  const sections = [
    ...(travelChoice ? ['How you travel'] : []),
    'Who is coming',
    ...(transfer ? ['Pick-up and drop-off'] : []),
    'Your details',
  ];
  const numbered = (title: string) => `${sections.indexOf(title) + 1}. ${title}`;
  const sharedPrices = [
    service.adultPrice !== null ? `${formatMoney(service.adultPrice, currency)} per adult` : null,
    service.childPrice !== null ? `${formatMoney(service.childPrice, currency)} per child` : null,
  ]
    .filter(Boolean)
    .join(', ');
  const vehiclePrices =
    service.privatePrice !== null
      ? formatMoney(service.privatePrice, currency)
      : service.privateTiers
          .map(
            (t) => `${privateTierLabel(t.upTo).toLowerCase()} ${formatMoney(t.amount, currency)}`,
          )
          .join(', ');

  return (
    <form
      method="post"
      noValidate
      onSubmit={(e) => void form.handleSubmit(onSubmit)(e)}
      aria-busy={pending}
      aria-label={
        onRequest
          ? `Request this ${transfer ? 'transfer' : 'trip'}`
          : `Book this ${transfer ? 'transfer' : 'trip'}`
      }
      className={cn(
        'grid gap-6',
        wide && 'lg:grid-cols-[minmax(0,1fr)_22.5rem] lg:items-start lg:gap-x-10',
      )}
    >
      <div className="grid min-w-0 gap-6">
        {travelChoice && (
          <div className={card}>
            <Controller
              control={form.control}
              name="isPrivate"
              render={({ field }) => (
                <FieldSet className="gap-3" data-testid="travel-choice">
                  <FieldLegend className={legend}>{numbered('How you travel')}</FieldLegend>
                  {[
                    {
                      value: false,
                      label: 'Shared seats',
                      price: sharedPrices,
                      hint: 'You share the vehicle with other guests.',
                    },
                    {
                      value: true,
                      label: 'Whole vehicle for your group',
                      price: vehiclePrices,
                      hint: 'Only your group rides. Infants are not counted.',
                    },
                  ].map((option) => (
                    <label key={option.label} className={choice}>
                      <input
                        type="radio"
                        name={field.name}
                        checked={field.value === option.value}
                        onChange={() => field.onChange(option.value)}
                        onBlur={field.onBlur}
                        className="mt-0.5 size-4 accent-primary"
                      />
                      <span className="grid gap-0.5">
                        <span className="font-medium">{option.label}</span>
                        {option.price && <span>{option.price}</span>}
                        <span className="text-muted-foreground">{option.hint}</span>
                      </span>
                    </label>
                  ))}
                </FieldSet>
              )}
            />
          </div>
        )}
        <div className={card}>
          <FieldSet className="gap-4">
            <FieldLegend className={legend}>{numbered('Who is coming')}</FieldLegend>
            <ul className="grid divide-y rounded-lg border">
              {rows.map((row) => (
                <li key={row.name}>
                  <PartyCounter row={row} control={form.control} canAdd={people < limit} />
                </li>
              ))}
            </ul>
            {offer.shared && offer.private && !transfer && (
              <Controller
                control={form.control}
                name="isPrivate"
                render={({ field }) => (
                  <label className="flex cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm has-checked:border-primary has-checked:bg-accent/40 has-focus-visible:ring-[3px] has-focus-visible:ring-ring/50">
                    <input
                      type="checkbox"
                      name={field.name}
                      checked={field.value === true}
                      onChange={(e) => field.onChange(e.target.checked)}
                      onBlur={field.onBlur}
                      className="mt-0.5 size-4 accent-primary"
                    />
                    <span className="grid gap-0.5">
                      <span className="font-medium">
                        {privateLabel === null
                          ? 'Make it a private trip'
                          : `Make it a private trip: ${privateLabel}`}
                      </span>
                      <span className="text-muted-foreground">
                        Your group gets the whole departure. The price is for the group, not per
                        person
                        {service.privateTiers.length > 0
                          ? `: ${service.privateTiers
                              .map(
                                (tier) =>
                                  `${privateTierLabel(tier.upTo).toLowerCase()} ${formatMoney(tier.amount, currency)}`,
                              )
                              .join(', ')}. Infants are not counted.`
                          : '.'}
                      </span>
                    </span>
                  </label>
                )}
              />
            )}
            <p className="text-xs text-muted-foreground" data-testid="seats-line">
              {seatsLine(departure, isPrivate, transfer)}
            </p>
          </FieldSet>
        </div>

        {transfer && (
          <div className={card}>
            <FieldSet className="gap-4">
              <FieldLegend className={legend}>{numbered('Pick-up and drop-off')}</FieldLegend>
              <FormField
                control={form.control}
                name="pickupPlace"
                label={service.routeFrom ? `Pick up in ${service.routeFrom}` : 'Pick-up place'}
                autoComplete="off"
                required
                hint={`Your hotel or address. ${businessName} tells you the pick-up time.`}
              />
              <FormField
                control={form.control}
                name="dropoffPlace"
                label={`${service.routeTo ? `Drop off in ${service.routeTo}` : 'Drop-off place'} (optional)`}
                autoComplete="off"
              />
            </FieldSet>
          </div>
        )}

        <div className={card}>
          <FieldSet className="gap-4">
            <FieldLegend className={legend}>{numbered('Your details')}</FieldLegend>
            <FormField
              control={form.control}
              name="guestName"
              label="Full name"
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
                hint={`${businessName} may call or message you about your trip.`}
              />
              <FormField
                control={form.control}
                name="guestEmail"
                label={onRequest ? 'Email' : 'Email (optional)'}
                type="email"
                autoComplete="email"
                required={onRequest}
                hint={
                  onRequest
                    ? `${businessName} answers your request by email.`
                    : 'For your receipt and booking link.'
                }
              />
            </div>
            <FormTextarea
              control={form.control}
              name="notes"
              label={`Notes for ${businessName} (optional)`}
              placeholder={
                transfer
                  ? 'Luggage, anything we should know'
                  : 'Your hotel for pick-up, dietary needs, anything we should know'
              }
              rows={3}
            />
          </FieldSet>
        </div>

        {after}
      </div>

      {/* The trip, the total and the button, on the right on wide screens; it stays in view. */}
      <aside
        aria-label="Your trip"
        className={cn(
          'grid gap-4 rounded-xl border bg-card p-5 text-card-foreground',
          wide && 'lg:sticky lg:top-6 lg:overflow-hidden lg:shadow-sm',
        )}
      >
        {tripCard}
        <section aria-labelledby="total-heading" className="grid gap-2">
          <h3 id="total-heading" className="sr-only">
            Total
          </h3>
          {!quote.ok ? (
            <p className="text-sm text-destructive-text">{quote.message}</p>
          ) : (
            <>
              <ul className="grid gap-1.5 text-sm" data-testid="price-lines">
                {quote.price.lines.map((l, i) => (
                  <li key={i} className="flex justify-between gap-3">
                    <span>
                      {priceLineLabel(l.label, transfer)} × {l.quantity}
                      {l.collection === 'INCLUDED' ? ' (included)' : ''}
                      {l.collection === 'PAY_ON_DAY' ? ' (paid on the day)' : ''}
                    </span>
                    <span className="tabular-nums">{formatMoney(l.amount, currency)}</span>
                  </li>
                ))}
              </ul>
              <p className="mt-1 flex justify-between gap-3 border-t pt-2.5 text-base font-bold">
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
                  Nothing to pay now: you pay {businessName} on the day.
                </p>
              ) : (
                <>
                  <p
                    className="flex justify-between gap-3 text-sm font-semibold text-primary"
                    data-testid="deposit-now"
                  >
                    <span>
                      Deposit to pay now
                      {service.depositPercent !== null ? ` (${service.depositPercent}%)` : ''}
                    </span>
                    <span className="tabular-nums">{formatMoney(deposit, currency)}</span>
                  </p>
                  <p className="flex justify-between gap-3 text-sm text-muted-foreground">
                    <span>To pay on the day</span>
                    <span className="tabular-nums">
                      {formatMoney(quote.price.totalAmount - deposit, currency)}
                    </span>
                  </p>
                </>
              )}
            </>
          )}
          {seatsWarning && <p className="text-sm text-warning-text">{seatsWarning}</p>}
        </section>

        {error && <Notice tone="error">{error}</Notice>}
        <Button type="submit" size="lg" disabled={pending} className="w-full">
          {!onRequest && deposit !== null && <Lock aria-hidden="true" />}
          {pending
            ? 'Please wait…'
            : onRequest
              ? 'Send request'
              : deposit !== null
                ? `Book and pay ${formatMoney(deposit, currency)}`
                : 'Book now'}
        </Button>
        {!onRequest && deposit !== null && (
          <p className="text-xs text-muted-foreground">
            You pay the deposit on PayMongo&apos;s secure page (card, GCash, Maya or QR Ph).{' '}
            {isPrivate ? (transfer ? 'The vehicle is' : 'The departure is') : 'Your seats are'} held
            for {BOOKING_HOLD_MINUTES} minutes while you pay, and the booking is confirmed once
            PayMongo tells us the deposit is paid.
          </p>
        )}
      </aside>
    </form>
  );
}

/** One age's counter in "Who is coming": − and + buttons around the number. */
function PartyCounter({
  row,
  control,
  canAdd,
}: {
  row: PartyRow;
  control: Control<GuestBookingFormValues, unknown, GuestBookingFormOutput>;
  /** False once the party fills the seats it can book. */
  canAdd: boolean;
}) {
  const id = `party-${row.name}`;
  return (
    <Controller
      control={control}
      name={row.name}
      render={({ field, fieldState }) => {
        const value = count(field.value);
        const set = (next: number) => field.onChange(String(next));
        const button =
          'grid size-11 place-items-center rounded-full border bg-background text-foreground hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none disabled:pointer-events-none disabled:text-muted-foreground disabled:opacity-60';
        return (
          <div className="grid gap-1 px-4 py-3">
            <div className="flex items-center justify-between gap-4">
              <span className="grid">
                <span id={id} className="text-sm font-medium">
                  {row.label}
                </span>
                <span className="text-xs text-muted-foreground">{row.hint}</span>
              </span>
              <span role="group" aria-labelledby={id} className="flex items-center gap-1">
                <button
                  type="button"
                  className={button}
                  aria-label={`One fewer ${row.one}`}
                  disabled={value <= row.min}
                  onClick={() => set(value - 1)}
                  onBlur={field.onBlur}
                >
                  <Minus aria-hidden="true" className="size-4" />
                </button>
                <output
                  aria-live="polite"
                  aria-labelledby={id}
                  className="w-9 text-center text-base font-semibold tabular-nums"
                  data-testid={`${row.name}-count`}
                >
                  {value}
                </output>
                <button
                  type="button"
                  className={button}
                  aria-label={`One more ${row.one}`}
                  disabled={!canAdd || value >= 999}
                  onClick={() => set(value + 1)}
                  onBlur={field.onBlur}
                >
                  <Plus aria-hidden="true" className="size-4" />
                </button>
              </span>
            </div>
            <FieldError errors={[fieldState.error]} />
          </div>
        );
      }}
    />
  );
}
