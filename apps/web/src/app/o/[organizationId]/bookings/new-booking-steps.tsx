'use client';

import { priceBooking, type PriceResult } from '@agova/booking';
import {
  bookingFormSchema,
  bookingResponseSchema,
  closedDatesResponseSchema,
  departureKey,
  departuresResponseSchema,
  emptyBookingForm,
  parseMoneyInput,
  servicesResponseSchema,
  type BookingDetail,
  type BookingFormOutput,
  type BookingFormValues,
  type ClosedDate,
  type Departure,
  type Service,
} from '@agova/validation';
import { zodResolver } from '@hookform/resolvers/zod';
import Link from 'next/link';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Controller,
  useForm,
  useWatch,
  type FieldErrors,
  type UseFormReturn,
} from 'react-hook-form';
import { FormField } from '@/components/form-field';
import { FormSelect } from '@/components/form-select';
import { FormTextarea } from '@/components/form-textarea';
import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { FieldLegend, FieldSet } from '@/components/ui/field';
import { apiError, apiRequest } from '@/lib/api-client';
import {
  BOOKING_STEPS,
  bookableServices,
  closedDatesLine,
  dayChoices,
  departureWhen,
  guestsStepSubtitle,
  monthRange,
  openDates,
  privateOnly,
  seatCheck,
  seatsLeftLine,
  stepCounter,
  stepProgress,
  tripCardLine,
  type BookingStepId,
  type SeatCheck,
} from '@/lib/booking-steps';
import { BOOKING_SOURCES, partyLabel, sourceLabel } from '@/lib/bookings';
import { departureTimeLabel, formatLocalDate } from '@/lib/departures';
import { notify } from '@/lib/notify';
import { fromPickerDate, toPickerDate, tripDates, tripRangeModifiers } from '@/lib/public-dates';
import { formatMoney } from '@/lib/services';
import { cn } from '@/lib/utils';

interface FlowProps {
  organizationId: string;
  currency: string;
  today: string;
  latest: string;
  /** The day to start the date step on. */
  date: string;
  /** A trip and departure (departureKey) picked already, as a departure's Book link does. */
  picked?: { serviceId: string; departure: string } | undefined;
  /** In the dialog, or on the New booking page. */
  layout: 'dialog' | 'page';
  /** Cancel, and Close once the booking is added. */
  onClose: () => void;
  /** Called with the booking as soon as it is saved. */
  onCreated?: (booking: BookingDetail) => void;
}

/**
 * "New booking" in steps (owner decision, 2026-12-09; the NewBookingFlow board): the trip, the
 * date and departure, the guests, the seats and price, a review, then done. The API checks the
 * seats and price again when the booking is confirmed.
 */
export function NewBookingSteps({
  date,
  onOpenChange,
  ...props
}: Omit<FlowProps, 'date' | 'layout' | 'onClose'> & {
  /** The day picked on the calendar or the list; null closes the dialog. */
  date: string | null;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={date !== null} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-xl"
        // The step's heading takes the focus instead (Flow).
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        {date !== null && (
          <NewBookingFlow
            {...props}
            date={date}
            layout="dialog"
            onClose={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

/** The steps; "Add another" starts them again, with a new idempotency key. */
export function NewBookingFlow(props: FlowProps) {
  const [round, setRound] = useState(0);
  return <Flow key={round} {...props} onAnother={() => setRound((n) => n + 1)} />;
}

type Load<T> = { state: 'loading' } | { state: 'error' } | { state: 'ok'; data: T };

const base = (organizationId: string) =>
  `/api/v1/organizations/${encodeURIComponent(organizationId)}` as const;

/**
 * Loads what `key` names, through the web origin (ADR-0009); null from `load` is an error. A new
 * key loads again; null loads nothing.
 */
function useLoad<T>(key: string | null, load: () => Promise<T | null>): Load<T> {
  const [result, setResult] = useState<{ key: string; load: Load<T> } | null>(null);
  useEffect(() => {
    if (key === null) return;
    let live = true;
    void (async () => {
      let next: Load<T>;
      try {
        const data = await load();
        next = data === null ? { state: 'error' } : { state: 'ok', data };
      } catch {
        next = { state: 'error' };
      }
      if (live) setResult({ key, load: next });
    })();
    return () => {
      live = false;
    };
    // The key names everything `load` reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return key !== null && result?.key === key ? result.load : { state: 'loading' };
}

async function fetchDepartures(
  organizationId: string,
  serviceId: string,
  from: string,
  to: string,
): Promise<Departure[] | null> {
  const res = await apiRequest(
    `${base(organizationId)}/departures?${new URLSearchParams({ from, to, serviceId })}`,
    'GET',
  );
  const parsed = res.ok && departuresResponseSchema.safeParse(await res.json());
  return parsed && parsed.success
    ? parsed.data.departures.filter((d) => d.serviceId === serviceId)
    : null;
}

interface MonthData {
  departures: Departure[];
  closed: ClosedDate[];
}

function count(value: string | undefined): number {
  return /^\d{1,3}$/.test((value ?? '').trim()) ? Number(value) : 0;
}

/** The step a field is on, to go back to when the API or the form refuses it. */
function stepOf(errors: FieldErrors<BookingFormValues>): BookingStepId {
  if (errors.departure) return 'when';
  if (errors.overrideAmount || errors.overrideReason) return 'price';
  if (errors.notes) return 'review';
  return 'guests';
}

type Save =
  | { state: 'idle' }
  | { state: 'saving' }
  | { state: 'refused'; message: string; conflict: boolean }
  | { state: 'offline' };

function Flow({
  organizationId,
  currency,
  today,
  latest,
  date: initialDate,
  picked: initialPick,
  layout,
  onClose,
  onCreated,
  onAnother,
}: FlowProps & { onAnother: () => void }) {
  const [step, setStep] = useState<BookingStepId | 'done'>(initialPick ? 'when' : 'trip');
  const [serviceId, setServiceId] = useState<string | null>(initialPick?.serviceId ?? null);
  const [tripError, setTripError] = useState<string | null>(null);
  const [date, setDate] = useState<string | null>(initialDate);
  const [month, setMonth] = useState(initialDate.slice(0, 7));
  const [attempt, setAttempt] = useState(0);
  const [save, setSave] = useState<Save>({ state: 'idle' });
  const [done, setDone] = useState<{ booking: BookingDetail; seats: Departure | null } | null>(
    null,
  );
  // Taken now, so the departures that have left stay the same while staff fill this in.
  const [now] = useState(() => new Date().toISOString());
  // One key per booking: a retry after a lost response returns the same booking, never a second.
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const form = useForm<BookingFormValues, unknown, BookingFormOutput>({
    resolver: zodResolver(bookingFormSchema),
    // Steps check their fields on Continue, not by submitting: a field is checked again as staff
    // type once they have left it, so a fixed error clears.
    mode: 'onTouched',
    defaultValues: emptyBookingForm(idempotencyKey, initialPick?.departure ?? ''),
  });
  const values = useWatch({ control: form.control });

  const services = useLoad(`services|${attempt}`, async () => {
    const res = await apiRequest(`${base(organizationId)}/services`, 'GET');
    const parsed = res.ok && servicesResponseSchema.safeParse(await res.json());
    return parsed && parsed.success ? bookableServices(parsed.data.services) : null;
  });
  const range = monthRange(month, today, latest);
  const monthData = useLoad<MonthData>(
    serviceId && range ? `month|${serviceId}|${range.from}|${range.to}|${attempt}` : null,
    async () => {
      if (!serviceId || !range) return null;
      const query = new URLSearchParams({ from: range.from, to: range.to });
      const [departures, closedRes] = await Promise.all([
        fetchDepartures(organizationId, serviceId, range.from, range.to),
        apiRequest(
          `${base(organizationId)}/services/${encodeURIComponent(serviceId)}/closed-dates?${query}`,
          'GET',
        ),
      ]);
      const closed = closedRes.ok && closedDatesResponseSchema.safeParse(await closedRes.json());
      return departures && closed && closed.success
        ? { departures, closed: closed.data.closedDates }
        : null;
    },
  );
  const service =
    services.state === 'ok' ? (services.data.find((s) => s.id === serviceId) ?? null) : null;
  const inView =
    monthData.state === 'ok'
      ? (monthData.data.departures.find((d) => departureKey(d) === values.departure) ?? null)
      : null;
  // The departure picked, kept when staff move on or look at another month.
  const [chosen, setChosen] = useState<Departure | null>(null);
  const departure = inView ?? (chosen && departureKey(chosen) === values.departure ? chosen : null);

  // Step 4 reads the departure again. An open date gets its own row once booked, so the departure
  // is found by its start, not its key.
  const fresh = useLoad<{ departure: Departure | null }>(
    step === 'price' && chosen && serviceId
      ? `fresh|${chosen.serviceId}|${chosen.startsAt}|${attempt}`
      : null,
    async () => {
      if (!chosen) return null;
      const list = await fetchDepartures(
        organizationId,
        chosen.serviceId,
        chosen.localDate,
        chosen.localDate,
      );
      return list && { departure: list.find((d) => d.startsAt === chosen.startsAt) ?? null };
    },
  );

  const party = {
    adults: count(values.adults),
    children: count(values.children),
    infants: count(values.infants),
    isPrivate: service?.privatePrice != null && (privateOnly(service) || values.isPrivate === true),
  };
  const people = party.adults + party.children + party.infants;
  const seats: SeatCheck | null =
    fresh.state === 'ok' && chosen
      ? seatCheck(fresh.data.departure, chosen, { people, isPrivate: party.isPrivate }, now)
      : null;
  const overrideAmount = values.override ? parseMoneyInput(values.overrideAmount ?? '') : null;
  const quote = service
    ? priceBooking(
        service,
        party,
        typeof overrideAmount === 'number'
          ? { amount: overrideAmount, reason: values.overrideReason ?? '' }
          : undefined,
      )
    : null;

  // Each step's heading takes the focus, so a screen reader reads where staff are.
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, [step]);

  function go(next: BookingStepId) {
    setSave({ state: 'idle' });
    setStep(next);
  }

  function pickTrip(next: Service) {
    setTripError(null);
    if (next.id === serviceId) return;
    setServiceId(next.id);
    setChosen(null);
    form.setValue('departure', '');
    form.setValue('isPrivate', privateOnly(next));
  }

  async function onContinue() {
    if (step === 'trip') {
      if (!service) {
        setTripError('Pick the trip.');
        return;
      }
      go('when');
    } else if (step === 'when') {
      if (!service) return;
      if (!(await form.trigger('departure'))) return;
      if (!departure) {
        form.setError('departure', { message: 'Pick a departure.' });
        return;
      }
      setChosen(departure);
      go('guests');
    } else if (step === 'guests') {
      const ok = await form.trigger([
        'adults',
        'children',
        'infants',
        'guestName',
        'guestPhone',
        'guestEmail',
        'source',
        'sourceNote',
      ]);
      if (ok) go('price');
    } else if (step === 'price') {
      if (!seats?.ok || !quote?.ok) return;
      if (await form.trigger(['overrideAmount', 'overrideReason'])) go('review');
    }
  }

  async function onSubmit(request: BookingFormOutput) {
    if (!service) return;
    setSave({ state: 'saving' });
    let res: Response;
    try {
      res = await apiRequest(`${base(organizationId)}/bookings`, 'POST', {
        ...request,
        isPrivate: service.privatePrice !== null && (privateOnly(service) || request.isPrivate),
      });
    } catch {
      setSave({ state: 'offline' });
      return;
    }
    if (!res.ok) {
      const error = await apiError(res);
      setSave({ state: 'refused', message: error.message, conflict: res.status === 409 });
      return;
    }
    const parsed = bookingResponseSchema.safeParse(await res.json().catch(() => null));
    if (!parsed.success) {
      // Saved, but the answer could not be read: the calendar shows it once refreshed.
      notify.success('Booking added.');
      onClose();
      return;
    }
    const booking = parsed.data.booking;
    notify.success(`Booking added. Reference ${booking.reference}.`);
    onCreated?.(booking);
    let after: Departure | null = null;
    try {
      const list = await fetchDepartures(
        organizationId,
        booking.departure.serviceId,
        booking.departure.localDate,
        booking.departure.localDate,
      );
      after = list?.find((d) => d.id === booking.departure.id) ?? null;
    } catch {
      // The seats line is left out.
    }
    setDone({ booking, seats: after });
    setSave({ state: 'idle' });
    setStep('done');
  }

  const confirm = form.handleSubmit(onSubmit, (errors) => go(stepOf(errors)));
  const index =
    step === 'done' ? BOOKING_STEPS.length - 1 : BOOKING_STEPS.findIndex((s) => s.id === step);
  const subtitle =
    step === 'trip'
      ? `${stepCounter('trip')} Pick the trip.`
      : step === 'when'
        ? `${stepCounter('when')} ${service?.name ?? ''}.`
        : step === 'guests' && service && departure
          ? guestsStepSubtitle(service.name, departure)
          : step === 'price'
            ? `${stepCounter('price')} Checked against the departure just now.`
            : step === 'review'
              ? `${stepCounter('review')} Nothing is booked until you confirm.`
              : step === 'done' && done
                ? `Reference ${done.booking.reference}.`
                : '';
  const saving = save.state === 'saving';

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (step === 'review' && !saving) void confirm(e);
      }}
      aria-busy={saving}
      className="grid min-w-0 gap-5"
      aria-label="New booking"
    >
      {layout === 'dialog' ? (
        <DialogHeader>
          <DialogTitle>New booking</DialogTitle>
          <DialogDescription>{subtitle}</DialogDescription>
        </DialogHeader>
      ) : (
        <div className="grid gap-1">
          <h2 className="text-xl font-semibold tracking-tight">New booking</h2>
          <p className="text-sm text-muted-foreground">{subtitle}</p>
        </div>
      )}
      <div
        role="progressbar"
        aria-label="Progress"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={step === 'done' ? 100 : stepProgress(step)}
        aria-valuetext={
          step === 'done' ? 'Done' : `${stepCounter(step)} ${BOOKING_STEPS[index]!.title}`
        }
        className="flex gap-1"
      >
        {BOOKING_STEPS.map((s, i) => (
          <span
            key={s.id}
            className={cn('h-1 flex-1 rounded-full', i <= index ? 'bg-primary' : 'bg-muted')}
          />
        ))}
      </div>
      <h3
        ref={heading}
        id="step-heading"
        tabIndex={-1}
        className="text-base font-semibold outline-none"
        data-testid="step-heading"
      >
        {step === 'done' ? 'Booking added' : BOOKING_STEPS[index]!.title}
      </h3>

      {/* A trip picked already that cannot be booked shows the trips instead. */}
      {(step === 'trip' || (step === 'when' && !service)) && (
        <TripStep
          services={services}
          currency={currency}
          selected={serviceId}
          error={tripError}
          onPick={pickTrip}
          onRetry={() => setAttempt((n) => n + 1)}
          organizationId={organizationId}
        />
      )}
      {step === 'when' && service && (
        <WhenStep
          form={form}
          today={today}
          latest={latest}
          now={now}
          date={date}
          trip={service && date ? tripDates(service, date) : null}
          month={month}
          monthData={monthData}
          onDate={(next) => {
            setDate(next);
            const choices =
              monthData.state === 'ok'
                ? dayChoices(monthData.data.departures, next, now).filter((c) => c.open)
                : [];
            form.setValue(
              'departure',
              choices.length === 1 ? departureKey(choices[0]!.departure) : '',
            );
          }}
          onMonth={setMonth}
          onRetry={() => setAttempt((n) => n + 1)}
        />
      )}
      {step === 'guests' && service && (
        <GuestsStep form={form} service={service} currency={currency} />
      )}
      {step === 'price' && (
        <PriceStep
          form={form}
          currency={currency}
          loading={fresh.state === 'loading'}
          failed={fresh.state === 'error'}
          seats={seats}
          quote={quote}
          override={values.override === true}
          onRetry={() => setAttempt((n) => n + 1)}
        />
      )}
      {step === 'review' && service && chosen && quote?.ok && (
        <ReviewStep
          form={form}
          service={service}
          departure={chosen}
          party={party}
          values={values}
          quote={quote}
          currency={currency}
          save={save}
          onBack={() => go('when')}
        />
      )}
      {step === 'done' && done && <DoneStep booking={done.booking} seats={done.seats} />}

      <div className="flex flex-col-reverse gap-2 border-t pt-4 sm:flex-row sm:justify-end">
        {step === 'done' ? (
          <>
            <Button type="button" variant="ghost" onClick={onClose}>
              Close
            </Button>
            <Button type="button" variant="outline" onClick={onAnother}>
              Add another
            </Button>
            {done && (
              <Button asChild>
                <Link href={`/o/${organizationId}/bookings/${done.booking.id}`}>Open booking</Link>
              </Button>
            )}
          </>
        ) : (
          <>
            <Button type="button" variant="ghost" onClick={onClose} disabled={saving}>
              Cancel
            </Button>
            {index > 0 && (
              <Button
                type="button"
                variant="outline"
                disabled={saving}
                onClick={() => go(BOOKING_STEPS[index - 1]!.id)}
              >
                Back
              </Button>
            )}
            {step === 'review' ? (
              <Button type="submit" disabled={saving} data-testid="step-confirm">
                {saving ? 'Saving…' : save.state === 'offline' ? 'Try again' : 'Confirm booking'}
              </Button>
            ) : (
              <Button
                type="button"
                onClick={() => void onContinue()}
                disabled={step === 'price' && (!seats?.ok || !quote?.ok)}
                data-testid="step-continue"
              >
                Continue
              </Button>
            )}
          </>
        )}
      </div>
    </form>
  );
}

function PriceStep({
  form,
  currency,
  loading,
  failed,
  seats,
  quote,
  override,
  onRetry,
}: {
  form: UseFormReturn<BookingFormValues, unknown, BookingFormOutput>;
  currency: string;
  loading: boolean;
  failed: boolean;
  seats: SeatCheck | null;
  quote: PriceResult | null;
  override: boolean;
  onRetry: () => void;
}) {
  return (
    <div className="grid gap-5">
      {loading ? (
        <p className="text-sm text-muted-foreground" role="status">
          Checking the seats…
        </p>
      ) : failed ? (
        <Retry onRetry={onRetry}>We could not check the seats right now. Please try again.</Retry>
      ) : seats ? (
        <Notice tone={seats.ok ? 'info' : 'error'}>{seats.message}</Notice>
      ) : null}

      <section aria-labelledby="price-heading" className="grid gap-2 rounded-lg border p-4">
        <h4 id="price-heading" className="text-sm font-semibold">
          Price
        </h4>
        {quote && !quote.ok ? (
          <p className="text-sm text-destructive-text" role="alert">
            {quote.message}
          </p>
        ) : quote?.ok ? (
          <PriceLines quote={quote} currency={currency} />
        ) : null}
      </section>

      <FieldSet>
        <Controller
          control={form.control}
          name="override"
          render={({ field }) => (
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                checked={field.value}
                onChange={(e) => field.onChange(e.target.checked)}
                onBlur={field.onBlur}
                className="mt-1 accent-primary"
              />
              <span className="grid gap-0.5">
                <span className="font-medium">Price charged instead</span>
                <span className="text-muted-foreground">
                  For a discount or an agreed rate. The guest sees this amount.
                </span>
              </span>
            </label>
          )}
        />
        {override && (
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField
              control={form.control}
              name="overrideAmount"
              label={`Price (${currency})`}
              inputMode="decimal"
              hint="Fees paid on the day are still added."
            />
            <FormField
              control={form.control}
              name="overrideReason"
              label="Reason"
              hint="For example: agent net rate."
            />
          </div>
        )}
      </FieldSet>
    </div>
  );
}

function PriceLines({
  quote,
  currency,
}: {
  quote: Extract<PriceResult, { ok: true }>;
  currency: string;
}) {
  return (
    <>
      <ul className="grid gap-1 text-sm" data-testid="price-lines">
        {quote.price.lines.map((l, i) => (
          <li key={i} className="flex justify-between gap-3">
            <span>
              {l.label}
              {l.kind !== 'PRIVATE' ? ` × ${l.quantity}` : ''}
              {l.collection === 'INCLUDED' ? ' (included)' : ''}
              {l.collection === 'PAY_ON_DAY' ? ' (paid on the day)' : ''}
            </span>
            <span className="tabular-nums">{formatMoney(l.amount, currency)}</span>
          </li>
        ))}
      </ul>
      {quote.price.overrideReason !== null && (
        <p className="flex justify-between gap-3 text-sm">
          <span>Price charged instead</span>
          <span className="tabular-nums">{formatMoney(quote.price.priceAmount, currency)}</span>
        </p>
      )}
      <p className="flex justify-between gap-3 border-t pt-2 font-semibold">
        <span>Total</span>
        <span className="tabular-nums" data-testid="total">
          {formatMoney(quote.price.totalAmount, currency)}
        </span>
      </p>
      {quote.price.payOnDayAmount > 0 && (
        <p className="text-xs text-muted-foreground">
          Includes {formatMoney(quote.price.payOnDayAmount, currency)} paid on the day.
        </p>
      )}
    </>
  );
}

function ReviewStep({
  form,
  service,
  departure,
  party,
  values,
  quote,
  currency,
  save,
  onBack,
}: {
  form: UseFormReturn<BookingFormValues, unknown, BookingFormOutput>;
  service: Service;
  departure: Departure;
  party: { adults: number; children: number; infants: number; isPrivate: boolean };
  values: Partial<BookingFormValues>;
  quote: Extract<PriceResult, { ok: true }>;
  currency: string;
  save: Save;
  onBack: () => void;
}) {
  const days =
    service.tourType === 'PACKAGE' && service.durationDays !== null
      ? ` · ${service.durationDays} days`
      : '';
  const guest = [values.guestName, values.guestPhone, values.guestEmail]
    .map((v) => v?.trim())
    .filter(Boolean)
    .join(' · ');
  const source = values.source
    ? [sourceLabel(values.source as (typeof BOOKING_SOURCES)[number]), values.sourceNote?.trim()]
        .filter(Boolean)
        .join(' · ')
    : '';
  const rows: [string, string][] = [
    ['Trip', service.name],
    ['When', `${departureWhen(departure)}${days}`],
    ['Party', `${partyLabel(party)}${party.isPrivate ? ' · private trip' : ''}`],
    ['Guest', guest],
    ['Came from', source],
    [
      'Total',
      `${formatMoney(quote.price.totalAmount, currency)}${
        quote.price.overrideReason !== null
          ? ` · charged instead (${quote.price.overrideReason})`
          : ''
      }`,
    ],
  ];
  return (
    <div className="grid gap-5">
      <dl className="grid gap-2 text-sm sm:grid-cols-[8rem_1fr]" data-testid="booking-review">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="min-w-0 break-words">{value}</dd>
          </div>
        ))}
      </dl>
      <FormTextarea
        control={form.control}
        name="notes"
        label="Note for your team"
        hint="Optional. Guests do not see it."
        rows={3}
      />
      {save.state === 'offline' && (
        <Notice tone="error">
          We could not reach Kumpas to save the booking. Check your connection and try again: trying
          again will not book it twice.
        </Notice>
      )}
      {save.state === 'refused' && (
        <div className="grid justify-items-start gap-2">
          <Notice tone="error">
            {save.message}
            {save.conflict ? ' Nothing was booked.' : ''}
          </Notice>
          {save.conflict && (
            <Button type="button" variant="outline" size="sm" onClick={onBack}>
              Change the date or departure
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

function DoneStep({ booking, seats }: { booking: BookingDetail; seats: Departure | null }) {
  return (
    <div className="grid gap-2 text-sm" role="status">
      <p>
        {booking.guest.name}, {partyLabel(booking)}, on {departureWhen(booking.departure)}.
      </p>
      {seats && <p className="text-muted-foreground">{seatsLeftLine(seats)}</p>}
    </div>
  );
}

function TripStep({
  services,
  currency,
  selected,
  error,
  onPick,
  onRetry,
  organizationId,
}: {
  services: Load<Service[]>;
  currency: string;
  selected: string | null;
  error: string | null;
  onPick: (service: Service) => void;
  onRetry: () => void;
  organizationId: string;
}) {
  if (services.state === 'loading') {
    return (
      <p className="text-sm text-muted-foreground" role="status">
        Loading trips…
      </p>
    );
  }
  if (services.state === 'error') {
    return (
      <Retry onRetry={onRetry}>We could not load your trips right now. Please try again.</Retry>
    );
  }
  if (services.data.length === 0) {
    return (
      <Notice tone="info">
        There are no trips to book yet.{' '}
        <a className="underline" href={`/o/${organizationId}/services/new`}>
          Add a trip
        </a>
        .
      </Notice>
    );
  }
  return (
    <fieldset
      className="grid gap-2"
      aria-labelledby="step-heading"
      aria-describedby={error ? 'trip-error' : undefined}
    >
      {services.data.map((s) => (
        <label
          key={s.id}
          className={cn(
            'flex cursor-pointer items-start gap-3 rounded-lg border p-3 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring',
            selected === s.id && 'border-primary bg-primary/5',
          )}
        >
          <input
            type="radio"
            name="trip"
            value={s.id}
            checked={selected === s.id}
            onChange={() => onPick(s)}
            className="mt-1 accent-primary"
          />
          <span className="grid min-w-0 gap-0.5">
            <span className="font-medium">
              {s.name}
              {s.status === 'DRAFT' && (
                <span className="ml-2 text-xs font-normal text-muted-foreground">Draft</span>
              )}
            </span>
            <span className="text-sm text-muted-foreground">{tripCardLine(s, currency)}</span>
          </span>
        </label>
      ))}
      {error && (
        <p id="trip-error" className="text-sm text-destructive-text" role="alert">
          {error}
        </p>
      )}
    </fieldset>
  );
}

function WhenStep({
  form,
  today,
  latest,
  now,
  date,
  trip,
  month,
  monthData,
  onDate,
  onMonth,
  onRetry,
}: {
  form: UseFormReturn<BookingFormValues, unknown, BookingFormOutput>;
  today: string;
  latest: string;
  now: string;
  date: string | null;
  /** The trip's days from the date picked: more than one for a package. */
  trip: { start: string; end: string } | null;
  month: string;
  monthData: Load<MonthData>;
  onDate: (date: string) => void;
  onMonth: (month: string) => void;
  onRetry: () => void;
}) {
  const ready = monthData.state === 'ok';
  const open = ready ? openDates(monthData.data.departures, now) : new Set<string>();
  const closed = ready ? monthData.data.closed : [];
  const choices = ready && date ? dayChoices(monthData.data.departures, date, now) : [];
  const inMonth = date !== null && date.slice(0, 7) === month;
  const closedLine = closedDatesLine(closed);
  const error = form.formState.errors.departure?.message;
  const range = tripRangeModifiers(trip);

  return (
    <div className="grid gap-4">
      <div className="grid gap-2 sm:grid-cols-[auto_1fr] sm:items-start sm:gap-4">
        <Calendar
          mode="single"
          className="mx-auto rounded-lg border sm:mx-0"
          selected={date ? toPickerDate(date) : undefined}
          month={toPickerDate(`${month}-01`)}
          onMonthChange={(value) => onMonth(fromPickerDate(value).slice(0, 7))}
          startMonth={toPickerDate(today)}
          endMonth={toPickerDate(latest)}
          disabled={(day: Date) => !open.has(fromPickerDate(day))}
          modifiers={{
            ...range.modifiers,
            // Closed dates inside the trip are not struck through: only the start must be open.
            closed: closed
              .filter((c) => !trip || c.date < trip.start || c.date > trip.end)
              .map((c) => toPickerDate(c.date)),
          }}
          modifiersClassNames={{ closed: 'line-through', ...range.classNames }}
          onSelect={(day) => {
            if (day) onDate(fromPickerDate(day));
          }}
        />
        <div className="grid min-w-0 gap-3">
          {monthData.state === 'loading' ? (
            <p className="text-sm text-muted-foreground" role="status">
              Loading dates…
            </p>
          ) : monthData.state === 'error' ? (
            <Retry onRetry={onRetry}>
              We could not load this month&apos;s dates right now. Please try again.
            </Retry>
          ) : !inMonth ? (
            <p className="text-sm text-muted-foreground">
              {open.size > 0
                ? 'Pick a date to see its departures.'
                : 'No dates left to book this month. Try the next month.'}
            </p>
          ) : (
            <Controller
              control={form.control}
              name="departure"
              render={({ field }) => (
                <fieldset
                  className="grid gap-2"
                  aria-describedby={error ? 'departure-error' : undefined}
                >
                  <legend className="mb-1 text-sm font-medium">
                    {trip && trip.end !== trip.start
                      ? `${formatLocalDate(trip.start)} to ${formatLocalDate(trip.end)}`
                      : formatLocalDate(date)}
                  </legend>
                  {choices.length === 0 && (
                    <p className="text-sm text-muted-foreground">
                      No departures on this day. Pick another date.
                    </p>
                  )}
                  {choices.map((c) => {
                    const key = departureKey(c.departure);
                    return (
                      <label
                        key={key}
                        className={cn(
                          'flex items-center gap-3 rounded-lg border p-3 text-sm has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring',
                          c.open ? 'cursor-pointer' : 'text-muted-foreground',
                          field.value === key && 'border-primary bg-primary/5',
                        )}
                      >
                        <input
                          type="radio"
                          name={field.name}
                          value={key}
                          checked={field.value === key}
                          disabled={!c.open}
                          onChange={() => field.onChange(key)}
                          onBlur={field.onBlur}
                          className="accent-primary"
                        />
                        <span className="font-medium tabular-nums">
                          {departureTimeLabel(c.departure)}
                        </span>
                        <span className="ml-auto text-right">{c.status}</span>
                      </label>
                    );
                  })}
                  {error && (
                    <p id="departure-error" className="text-sm text-destructive-text" role="alert">
                      {error}
                    </p>
                  )}
                </fieldset>
              )}
            />
          )}
        </div>
      </div>
      {closedLine && <p className="text-xs text-muted-foreground">{closedLine}</p>}
    </div>
  );
}

function GuestsStep({
  form,
  service,
  currency,
}: {
  form: UseFormReturn<BookingFormValues, unknown, BookingFormOutput>;
  service: Service;
  currency: string;
}) {
  const onlyPrivate = privateOnly(service);
  const privateAt = formatMoney(service.privatePrice ?? 0, currency);
  return (
    <div className="grid gap-5">
      <FieldSet>
        <FieldLegend variant="label">Party</FieldLegend>
        <div className="grid grid-cols-3 gap-3">
          <FormField control={form.control} name="adults" label="Adults" inputMode="numeric" />
          <FormField control={form.control} name="children" label="Children" inputMode="numeric" />
          <FormField control={form.control} name="infants" label="Infants" inputMode="numeric" />
        </div>
        <p className="text-xs text-muted-foreground">Everyone aboard takes a seat, infants too.</p>
        {onlyPrivate ? (
          <p className="text-sm">Private only: the group takes every seat, at {privateAt}.</p>
        ) : (
          service.privatePrice !== null && (
            <Controller
              control={form.control}
              name="isPrivate"
              render={({ field }) => (
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={field.value}
                    onChange={(e) => field.onChange(e.target.checked)}
                    onBlur={field.onBlur}
                    className="accent-primary"
                  />
                  Private trip: the group takes every seat, at {privateAt}
                </label>
              )}
            />
          )
        )}
      </FieldSet>

      <FieldSet>
        <FieldLegend variant="label">Guest</FieldLegend>
        <FormField
          control={form.control}
          name="guestName"
          label="Name"
          autoComplete="off"
          required
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            control={form.control}
            name="guestPhone"
            label="Phone"
            type="tel"
            autoComplete="off"
            required
          />
          <FormField
            control={form.control}
            name="guestEmail"
            label="Email"
            type="email"
            autoComplete="off"
            hint="Optional."
          />
        </div>
      </FieldSet>

      <div className="grid gap-4 sm:grid-cols-2">
        <FormSelect
          control={form.control}
          name="source"
          label="Came from"
          placeholder="Pick one"
          required
          options={BOOKING_SOURCES.map((s) => ({ value: s, label: sourceLabel(s) }))}
        />
        <FormField
          control={form.control}
          name="sourceNote"
          label="Hotel, agent or note"
          hint="Optional."
        />
      </div>
    </div>
  );
}

function Retry({ children, onRetry }: { children: ReactNode; onRetry: () => void }) {
  return (
    <div className="grid justify-items-start gap-2">
      <Notice tone="error">{children}</Notice>
      <Button type="button" variant="outline" size="sm" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}
