'use client';

import {
  bookingFormSchema,
  closedDatesResponseSchema,
  departureKey,
  departuresResponseSchema,
  emptyBookingForm,
  servicesResponseSchema,
  type BookingDetail,
  type BookingFormOutput,
  type BookingFormValues,
  type ClosedDate,
  type Departure,
  type Service,
} from '@agova/validation';
import { zodResolver } from '@hookform/resolvers/zod';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Controller, useForm, useWatch, type UseFormReturn } from 'react-hook-form';
import { FormField } from '@/components/form-field';
import { FormSelect } from '@/components/form-select';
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
import { apiRequest } from '@/lib/api-client';
import {
  BOOKING_STEPS,
  bookableServices,
  closedDatesLine,
  dayChoices,
  guestsStepSubtitle,
  monthRange,
  openDates,
  privateOnly,
  stepCounter,
  stepProgress,
  tripCardLine,
  type BookingStepId,
} from '@/lib/booking-steps';
import { BOOKING_SOURCES, sourceLabel } from '@/lib/bookings';
import { departureTimeLabel, formatLocalDate } from '@/lib/departures';
import { fromPickerDate, toPickerDate } from '@/lib/public-dates';
import { formatMoney } from '@/lib/services';
import { cn } from '@/lib/utils';

interface NewBookingStepsProps {
  organizationId: string;
  currency: string;
  today: string;
  latest: string;
  /** The day picked on the calendar; null closes the dialog. */
  date: string | null;
  onOpenChange: (open: boolean) => void;
  /** Called with the new booking (the review step, next). */
  onCreated: (booking: BookingDetail) => void;
}

/**
 * "New booking" in steps (owner decision, 2026-12-09; the NewBookingFlow board): the trip, the
 * date and departure, the guests, then the seats and price and a review. The API checks the
 * seats and price again when saving.
 */
export function NewBookingSteps({
  organizationId,
  currency,
  today,
  latest,
  date,
  onOpenChange,
}: NewBookingStepsProps) {
  return (
    <Dialog open={date !== null} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-xl"
        // The step's heading takes the focus instead (Flow).
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        {date !== null && (
          <Flow
            organizationId={organizationId}
            currency={currency}
            today={today}
            latest={latest}
            date={date}
            onCancel={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

type Load<T> = { state: 'loading' } | { state: 'error' } | { state: 'ok'; data: T };

const base = (organizationId: string) =>
  `/api/v1/organizations/${encodeURIComponent(organizationId)}` as const;

/** The services staff can book, through the web origin (ADR-0009). */
function useServices(organizationId: string, attempt: number): Load<Service[]> {
  const [result, setResult] = useState<{ attempt: number; load: Load<Service[]> } | null>(null);
  useEffect(() => {
    let live = true;
    void (async () => {
      let load: Load<Service[]>;
      try {
        const res = await apiRequest(`${base(organizationId)}/services`, 'GET');
        const parsed = res.ok && servicesResponseSchema.safeParse(await res.json());
        load =
          parsed && parsed.success
            ? { state: 'ok', data: bookableServices(parsed.data.services) }
            : { state: 'error' };
      } catch {
        load = { state: 'error' };
      }
      if (live) setResult({ attempt, load });
    })();
    return () => {
      live = false;
    };
  }, [organizationId, attempt]);
  return result?.attempt === attempt ? result.load : { state: 'loading' };
}

interface MonthData {
  departures: Departure[];
  closed: ClosedDate[];
}

/** A trip's departures and closed dates in the month shown, from today to `latest`. */
function useMonth(
  organizationId: string,
  serviceId: string | null,
  range: { from: string; to: string } | null,
  attempt: number,
): Load<MonthData> {
  const key = serviceId && range ? `${serviceId}|${range.from}|${range.to}|${attempt}` : null;
  const [result, setResult] = useState<{ key: string; load: Load<MonthData> } | null>(null);
  useEffect(() => {
    if (key === null || !serviceId || !range) return;
    let live = true;
    void (async () => {
      let load: Load<MonthData>;
      try {
        const query = new URLSearchParams({ from: range.from, to: range.to });
        const [departuresRes, closedRes] = await Promise.all([
          apiRequest(
            `${base(organizationId)}/departures?${new URLSearchParams({ ...Object.fromEntries(query), serviceId })}`,
            'GET',
          ),
          apiRequest(
            `${base(organizationId)}/services/${encodeURIComponent(serviceId)}/closed-dates?${query}`,
            'GET',
          ),
        ]);
        const departures =
          departuresRes.ok && departuresResponseSchema.safeParse(await departuresRes.json());
        const closed = closedRes.ok && closedDatesResponseSchema.safeParse(await closedRes.json());
        load =
          departures && departures.success && closed && closed.success
            ? {
                state: 'ok',
                data: {
                  departures: departures.data.departures.filter((d) => d.serviceId === serviceId),
                  closed: closed.data.closedDates,
                },
              }
            : { state: 'error' };
      } catch {
        load = { state: 'error' };
      }
      if (live) setResult({ key, load });
    })();
    return () => {
      live = false;
    };
    // The key names everything the request reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  if (key === null) return { state: 'loading' };
  return result?.key === key ? result.load : { state: 'loading' };
}

interface FlowProps {
  organizationId: string;
  currency: string;
  today: string;
  latest: string;
  date: string;
}

function Flow({
  organizationId,
  currency,
  today,
  latest,
  date: initialDate,
  onCancel,
}: FlowProps & { onCancel: () => void }) {
  const [step, setStep] = useState<BookingStepId>('trip');
  const [serviceId, setServiceId] = useState<string | null>(null);
  const [tripError, setTripError] = useState<string | null>(null);
  const [date, setDate] = useState<string | null>(initialDate);
  const [month, setMonth] = useState(initialDate.slice(0, 7));
  const [servicesAttempt, setServicesAttempt] = useState(0);
  const [monthAttempt, setMonthAttempt] = useState(0);
  // Taken now, so the departures that have left stay the same while staff fill this in.
  const [now] = useState(() => new Date().toISOString());
  // One key per booking this dialog makes: a retry after a lost response returns the same booking.
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const form = useForm<BookingFormValues, unknown, BookingFormOutput>({
    resolver: zodResolver(bookingFormSchema),
    defaultValues: emptyBookingForm(idempotencyKey),
  });
  const services = useServices(organizationId, servicesAttempt);
  const range = monthRange(month, today, latest);
  const monthData = useMonth(organizationId, serviceId, range, monthAttempt);
  const service =
    services.state === 'ok' ? (services.data.find((s) => s.id === serviceId) ?? null) : null;
  const picked = useWatch({ control: form.control, name: 'departure' });
  const inView =
    monthData.state === 'ok'
      ? (monthData.data.departures.find((d) => departureKey(d) === picked) ?? null)
      : null;
  // The departure picked, kept when staff move on or look at another month.
  const [chosen, setChosen] = useState<Departure | null>(null);
  const departure = inView ?? (chosen && departureKey(chosen) === picked ? chosen : null);

  // Each step's heading takes the focus, so a screen reader reads where staff are.
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, [step]);

  function go(next: BookingStepId) {
    setStep(next);
  }

  function pickTrip(next: Service) {
    setTripError(null);
    if (next.id === serviceId) return;
    setServiceId(next.id);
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
    }
  }

  const index = BOOKING_STEPS.findIndex((s) => s.id === step);
  const subtitle =
    step === 'trip'
      ? `${stepCounter('trip')} Pick the trip.`
      : step === 'when'
        ? `${stepCounter('when')} ${service?.name ?? ''}.`
        : step === 'guests' && service && departure
          ? guestsStepSubtitle(service.name, departure)
          : stepCounter(step);

  return (
    <form
      noValidate
      onSubmit={(e) => e.preventDefault()}
      className="grid min-w-0 gap-5"
      aria-label="New booking"
    >
      <DialogHeader>
        <DialogTitle>New booking</DialogTitle>
        <DialogDescription>{subtitle}</DialogDescription>
      </DialogHeader>
      <div
        role="progressbar"
        aria-label="Progress"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={stepProgress(step)}
        aria-valuetext={`${stepCounter(step)} ${BOOKING_STEPS[index]!.title}`}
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
        {BOOKING_STEPS[index]!.title}
      </h3>

      {step === 'trip' && (
        <TripStep
          services={services}
          currency={currency}
          selected={serviceId}
          error={tripError}
          onPick={pickTrip}
          onRetry={() => setServicesAttempt((n) => n + 1)}
          organizationId={organizationId}
        />
      )}
      {step === 'when' && (
        <WhenStep
          form={form}
          today={today}
          latest={latest}
          now={now}
          date={date}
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
          onRetry={() => setMonthAttempt((n) => n + 1)}
        />
      )}
      {step === 'guests' && service && (
        <GuestsStep form={form} service={service} currency={currency} />
      )}
      {(step === 'price' || step === 'review') && (
        <Notice tone="info">The seats, price and review steps come next.</Notice>
      )}

      <div className="flex flex-col-reverse gap-2 border-t pt-4 sm:flex-row sm:justify-end">
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        {index > 0 && (
          <Button type="button" variant="outline" onClick={() => go(BOOKING_STEPS[index - 1]!.id)}>
            Back
          </Button>
        )}
        {(step === 'trip' || step === 'when' || step === 'guests') && (
          <Button type="button" onClick={() => void onContinue()} data-testid="step-continue">
            Continue
          </Button>
        )}
      </div>
    </form>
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
          modifiers={{ closed: closed.map((c) => toPickerDate(c.date)) }}
          modifiersClassNames={{ closed: 'line-through' }}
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
                  <legend className="mb-1 text-sm font-medium">{formatLocalDate(date)}</legend>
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
