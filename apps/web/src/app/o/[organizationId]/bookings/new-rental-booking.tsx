'use client';

import { priceRental } from '@agova/booking';
import {
  bookingResponseSchema,
  closedDatesResponseSchema,
  emptyRentalBookingForm,
  rentalAvailabilityResponseSchema,
  rentalBookingFormSchema,
  servicesResponseSchema,
  type BookingDetail,
  type ClosedDate,
  type RentalAvailability,
  type RentalBookingFormOutput,
  type RentalBookingFormValues,
  type RentalPeriodUnit,
  type Service,
} from '@agova/validation';
import { zodResolver } from '@hookform/resolvers/zod';
import { CalendarIcon, Check, KeyRound, Minus, Plus } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useForm, useWatch, type UseFormReturn } from 'react-hook-form';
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
import { FieldSet } from '@/components/ui/field';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { apiError, apiRequest } from '@/lib/api-client';
import { closedDatesLine, monthRange } from '@/lib/booking-steps';
import { BOOKING_SOURCES, sourceLabel } from '@/lib/bookings';
import { formatLocalDate } from '@/lib/departures';
import { notify } from '@/lib/notify';
import { fromPickerDate, toPickerDate } from '@/lib/public-dates';
import {
  dayCards,
  freeHeadline,
  itemsNeeded,
  lengthChoices,
  lengthLabel,
  minuteOf,
  pickupTimes,
  RENTAL_BOOKING_STEPS,
  rentalChoiceLine,
  rentalStepCounter,
  rentalUnits,
  returnOf,
  returnLine,
  type RentalBookingStepId,
} from '@/lib/rental-booking';
import { openingHoursLabel } from '@/lib/service-list';
import { formatMoney } from '@/lib/services';
import { cn } from '@/lib/utils';

type RentalService = Service & { rental: NonNullable<Service['rental']> };

interface FlowProps {
  organizationId: string;
  currency: string;
  today: string;
  latest: string;
  /** The rental picked already, as its page's New booking does. */
  serviceId?: string | undefined;
  /** The pick-up date to start on, as a day's New booking does. */
  date?: string | undefined;
  onClose: () => void;
  /** Called with the booking as soon as it is saved. */
  onCreated?: (booking: BookingDetail) => void;
}

/** "New booking" for a rental: the button and its dialog (ADR-0021, task 7). */
export function NewRentalBookingButton({
  size = 'lg',
  className,
  ...props
}: Omit<FlowProps, 'onClose'> & { size?: 'sm' | 'default' | 'lg'; className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        type="button"
        size={size}
        className={className}
        onClick={() => setOpen(true)}
        data-testid="new-rental-booking"
      >
        <Plus aria-hidden /> New booking
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-[640px]"
          onOpenAutoFocus={(e) => e.preventDefault()}
        >
          {open && <NewRentalBookingFlow {...props} onClose={() => setOpen(false)} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

/** The rental steps in a dialog, opened on a date; null closes it (Bookings, ADR-0021 task 8). */
export function NewRentalBookingDialog({
  date,
  onOpenChange,
  ...props
}: Omit<FlowProps, 'date' | 'onClose'> & {
  date: string | null;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={date !== null} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-[640px]"
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        {date !== null && (
          <NewRentalBookingFlow {...props} date={date} onClose={() => onOpenChange(false)} />
        )}
      </DialogContent>
    </Dialog>
  );
}

/** The steps; "Add another" starts them again, with a new idempotency key. */
export function NewRentalBookingFlow(props: FlowProps) {
  const [round, setRound] = useState(0);
  return <Flow key={round} {...props} onAnother={() => setRound((n) => n + 1)} />;
}

type Load<T> =
  { state: 'loading' } | { state: 'error'; message?: string } | { state: 'ok'; data: T };

const base = (organizationId: string) =>
  `/api/v1/organizations/${encodeURIComponent(organizationId)}` as const;

/** Loads what `key` names; null loads nothing. A thrown Error's message is shown. */
function useLoad<T>(key: string | null, load: () => Promise<T>): Load<T> {
  const [result, setResult] = useState<{ key: string; load: Load<T> } | null>(null);
  useEffect(() => {
    if (key === null) return;
    let live = true;
    void (async () => {
      let next: Load<T>;
      try {
        next = { state: 'ok', data: await load() };
      } catch (err) {
        next = { state: 'error', message: err instanceof LoadRefused ? err.message : undefined };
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

/** The API's refusal, to show as it is worded. */
class LoadRefused extends Error {}

type Save =
  | { state: 'idle' }
  | { state: 'saving' }
  | { state: 'refused'; message: string; conflict: boolean }
  | { state: 'offline' };

function num(value: string | undefined): number {
  return /^\d{1,4}$/.test((value ?? '').trim()) ? Number(value) : 0;
}

function Flow({
  organizationId,
  currency,
  today,
  latest,
  serviceId: initialService,
  date: initialDate,
  onClose,
  onCreated,
  onAnother,
}: FlowProps & { onAnother: () => void }) {
  const [step, setStep] = useState<RentalBookingStepId | 'done'>(initialService ? 'when' : 'item');
  const [attempt, setAttempt] = useState(0);
  const [month, setMonth] = useState((initialDate ?? today).slice(0, 7));
  const [whenError, setWhenError] = useState<string | null>(null);
  const [save, setSave] = useState<Save>({ state: 'idle' });
  const [done, setDone] = useState<BookingDetail | null>(null);
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const form = useForm<RentalBookingFormValues, unknown, RentalBookingFormOutput>({
    resolver: zodResolver(rentalBookingFormSchema),
    mode: 'onTouched',
    defaultValues: {
      ...emptyRentalBookingForm(idempotencyKey, initialService ?? ''),
      date: initialDate ?? '',
    },
  });
  const values = useWatch({ control: form.control });

  const services = useLoad(`services|${attempt}`, async () => {
    const res = await apiRequest(`${base(organizationId)}/services`, 'GET');
    const parsed = res.ok && servicesResponseSchema.safeParse(await res.json());
    if (!parsed || !parsed.success) throw new Error('services');
    return parsed.data.services
      .filter((s): s is RentalService => s.rental !== null && s.status !== 'ARCHIVED')
      .sort((a, b) => a.name.localeCompare(b.name));
  });
  const service =
    services.state === 'ok' ? (services.data.find((s) => s.id === values.serviceId) ?? null) : null;

  const range = monthRange(month, today, latest);
  const closed = useLoad<ClosedDate[]>(
    service && range ? `closed|${service.id}|${range.from}|${range.to}|${attempt}` : null,
    async () => {
      if (!service || !range) return [];
      const query = new URLSearchParams({ from: range.from, to: range.to });
      const res = await apiRequest(
        `${base(organizationId)}/services/${encodeURIComponent(service.id)}/closed-dates?${query}`,
        'GET',
      );
      const parsed = res.ok && closedDatesResponseSchema.safeParse(await res.json());
      if (!parsed || !parsed.success) throw new Error('closed');
      return parsed.data.closedDates;
    },
  );

  const unit = values.unit ?? 'DAY';
  const length = num(values.length);
  const count = num(values.count);
  const guests = num(values.guests);
  const ready =
    service !== null && !!values.date && !!values.startTime && length > 0 && step !== 'item';
  const availability = useLoad<RentalAvailability>(
    ready
      ? `free|${service.id}|${values.date}|${values.startTime}|${unit}|${length}|${attempt}`
      : null,
    async () => {
      if (!service) throw new Error('none');
      const query = new URLSearchParams({
        date: values.date ?? '',
        startTime: values.startTime ?? '',
        unit,
        length: String(length),
      });
      const res = await apiRequest(
        `${base(organizationId)}/services/${encodeURIComponent(service.id)}/rental-availability?${query}`,
        'GET',
      );
      if (!res.ok) {
        if (res.status >= 400 && res.status < 500)
          throw new LoadRefused((await apiError(res)).message);
        throw new Error('availability');
      }
      const parsed = rentalAvailabilityResponseSchema.safeParse(await res.json());
      if (!parsed.success) throw new Error('availability');
      return parsed.data.availability;
    },
  );

  const quote = service
    ? priceRental(
        { name: service.name, ...service.rental },
        {
          unit,
          length,
          count,
          guests,
          startMinute: minuteOf(values.startTime ?? '') ?? 0,
        },
      )
    : null;

  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, [step]);

  function go(next: RentalBookingStepId | 'done') {
    setWhenError(null);
    if (next !== 'done') setSave((s) => (s.state === 'saving' ? s : { state: 'idle' }));
    setStep(next);
  }

  function pickRental(next: RentalService) {
    const units = rentalUnits(next.rental);
    const firstUnit = units.includes(unit) ? unit : units[0]!;
    const shortest = (firstUnit === 'HOUR' ? next.rental.minHours : next.rental.minDays) ?? 1;
    form.setValue('serviceId', next.id);
    form.setValue('unit', firstUnit);
    form.setValue('length', String(shortest));
    form.setValue('startTime', '');
    form.setValue('count', '1');
    form.setValue('guests', '1');
    go('when');
  }

  async function onContinue() {
    if (step === 'item') {
      if (service) go('when');
      else setWhenError('Pick what is being rented.');
    } else if (step === 'when') {
      const ok = await form.trigger(['date', 'startTime', 'unit', 'length', 'count', 'guests']);
      if (!ok) return;
      if (quote && !quote.ok) {
        setWhenError(quote.message);
        return;
      }
      if (availability.state !== 'ok') {
        setWhenError(
          availability.state === 'error' && availability.message
            ? availability.message
            : 'Wait for the free items to be checked.',
        );
        return;
      }
      if (availability.data.free < count) {
        setWhenError(freeHeadline(availability.data.free, count).text + '.');
        return;
      }
      go('guest');
    } else if (step === 'guest') {
      const ok = await form.trigger([
        'guestName',
        'guestPhone',
        'guestEmail',
        'source',
        'sourceNote',
      ]);
      if (ok) go('review');
    }
  }

  async function onSubmit(request: RentalBookingFormOutput) {
    setSave({ state: 'saving' });
    let res: Response;
    try {
      res = await apiRequest(`${base(organizationId)}/bookings/rentals`, 'POST', request);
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
      notify.success('Booking added.');
      onClose();
      return;
    }
    const booking = parsed.data.booking;
    notify.success(`Booking added. Reference ${booking.reference}.`);
    onCreated?.(booking);
    setDone(booking);
    setSave({ state: 'idle' });
    setStep('done');
  }

  const confirm = form.handleSubmit(onSubmit, (errors) => {
    if (errors.date || errors.startTime || errors.length || errors.count || errors.guests) {
      go('when');
    } else if (errors.notes) {
      go('review');
    } else {
      go('guest');
    }
  });
  const index =
    step === 'done'
      ? RENTAL_BOOKING_STEPS.length - 1
      : RENTAL_BOOKING_STEPS.findIndex((s) => s.id === step);
  const subtitle =
    step === 'item'
      ? `${rentalStepCounter('item')} Pick what is being rented.`
      : step === 'when'
        ? `${rentalStepCounter('when')} ${service?.name ?? ''}, checked against the bookings just now.`
        : step === 'guest'
          ? `${rentalStepCounter('guest')} Who is renting.`
          : step === 'review'
            ? `${rentalStepCounter('review')} Nothing is booked until you confirm.`
            : done
              ? `Reference ${done.reference}.`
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
      aria-label="New booking: rental"
    >
      <DialogHeader>
        <div className="flex items-start gap-3">
          <span
            aria-hidden="true"
            className="grid size-9 flex-none place-items-center rounded-lg border border-rental-border bg-rental-subtle text-rental-text"
          >
            <KeyRound className="size-[18px]" />
          </span>
          <div className="grid gap-0.5 text-left">
            <DialogTitle>New booking: rental</DialogTitle>
            <DialogDescription>{subtitle}</DialogDescription>
          </div>
        </div>
      </DialogHeader>
      {step !== 'done' && (
        <ol
          aria-label="Steps"
          className="-mx-6 grid grid-cols-4 gap-1.5 border-b px-6 pb-4"
          data-testid="steps"
        >
          {RENTAL_BOOKING_STEPS.map((s, i) => (
            <li
              key={s.id}
              aria-current={i === index ? 'step' : undefined}
              className="grid content-start gap-1.5"
            >
              <span
                aria-hidden="true"
                className={cn('h-1 rounded-full', i <= index ? 'bg-primary' : 'bg-muted')}
              />
              <span
                className={cn(
                  'text-xs',
                  i === index ? 'font-semibold text-foreground' : 'text-muted-foreground',
                )}
              >
                <span className="sm:hidden">{i + 1}</span>
                <span className="hidden sm:inline">
                  {i + 1}. {s.title}
                </span>
              </span>
            </li>
          ))}
        </ol>
      )}
      {step === 'done' ? (
        <div className="grid justify-items-center gap-3 pt-4 text-center">
          <span
            aria-hidden="true"
            className="grid size-12 place-items-center rounded-full bg-success-subtle text-success"
          >
            <Check className="size-6" />
          </span>
          <h3
            ref={heading}
            tabIndex={-1}
            className="text-lg font-semibold outline-none"
            data-testid="step-heading"
          >
            Booking added
          </h3>
        </div>
      ) : (
        <h3 ref={heading} tabIndex={-1} className="sr-only" data-testid="step-heading">
          {RENTAL_BOOKING_STEPS[index]!.title}
        </h3>
      )}

      {step === 'item' && (
        <ItemStep
          services={services}
          currency={currency}
          selected={values.serviceId ?? ''}
          error={whenError}
          onPick={pickRental}
          onRetry={() => setAttempt((n) => n + 1)}
        />
      )}
      {step === 'when' && services.state === 'loading' && (
        <p className="text-sm text-muted-foreground">Loading…</p>
      )}
      {step === 'when' && services.state === 'error' && (
        <Retry onRetry={() => setAttempt((n) => n + 1)}>We could not load the rentals.</Retry>
      )}
      {step === 'when' && services.state === 'ok' && !service && (
        <Notice tone="info">
          This rental cannot be booked.{' '}
          <button type="button" className="underline" onClick={() => go('item')}>
            Pick another
          </button>
        </Notice>
      )}
      {step === 'when' && service && (
        <WhenStep
          form={form}
          service={service}
          currency={currency}
          today={today}
          latest={latest}
          month={month}
          onMonth={setMonth}
          closed={closed.state === 'ok' ? closed.data : []}
          availability={availability}
          count={count}
          guests={guests}
          error={whenError}
          onChange={() => go('item')}
          onRetry={() => setAttempt((n) => n + 1)}
        />
      )}
      {step === 'guest' && <GuestStep form={form} />}
      {step === 'review' && service && quote?.ok && (
        <ReviewStep
          form={form}
          service={service}
          values={values}
          total={quote.price.totalAmount}
          currency={currency}
          save={save}
          onBack={() => go('when')}
        />
      )}
      {step === 'done' && done && <DoneStep booking={done} />}

      <div className="-mx-6 flex flex-wrap items-center gap-2 border-t px-6 pt-4">
        {step === 'done' ? (
          <>
            <Button type="button" variant="outline" onClick={onAnother}>
              Add another
            </Button>
            <span className="ml-auto flex gap-2">
              <Button type="button" variant="outline" onClick={onClose}>
                Close
              </Button>
              {done && (
                <Button asChild>
                  <Link href={`/o/${organizationId}/bookings/${done.id}`}>Open booking</Link>
                </Button>
              )}
            </span>
          </>
        ) : (
          <>
            {index > 0 && (
              <Button
                type="button"
                variant="outline"
                disabled={saving}
                onClick={() => go(RENTAL_BOOKING_STEPS[index - 1]!.id)}
              >
                Back
              </Button>
            )}
            {index === 0 && (
              <Button type="button" variant="outline" onClick={onClose}>
                Cancel
              </Button>
            )}
            {step === 'review' ? (
              <Button
                key="confirm"
                type="submit"
                className="ml-auto"
                disabled={saving}
                data-testid="step-confirm"
              >
                {saving ? 'Saving…' : save.state === 'offline' ? 'Try again' : 'Confirm booking'}
              </Button>
            ) : (
              <Button
                key="continue"
                type="button"
                className="ml-auto"
                onClick={() => void onContinue()}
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

const CHOICE =
  'flex gap-3 rounded-xl border px-3.5 py-3 text-sm has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring';
const CHOSEN = 'border-primary bg-primary/5 ring-1 ring-primary';

function ItemStep({
  services,
  currency,
  selected,
  error,
  onPick,
  onRetry,
}: {
  services: Load<RentalService[]>;
  currency: string;
  selected: string;
  error: string | null;
  onPick: (service: RentalService) => void;
  onRetry: () => void;
}) {
  if (services.state === 'loading')
    return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (services.state === 'error') {
    return <Retry onRetry={onRetry}>We could not load the rentals.</Retry>;
  }
  if (services.data.length === 0) {
    return <Notice tone="info">There are no rentals to book. Add one in Services.</Notice>;
  }
  return (
    <fieldset className="grid gap-2">
      <legend className="sr-only">Rental</legend>
      {services.data.map((s) => (
        <label key={s.id} className={cn(CHOICE, 'cursor-pointer', selected === s.id && CHOSEN)}>
          <input
            type="radio"
            name="rental"
            className="mt-1 accent-primary"
            checked={selected === s.id}
            onChange={() => onPick(s)}
          />
          <span className="grid gap-0.5">
            <span className="font-semibold">{s.name}</span>
            <span className="text-xs text-muted-foreground">
              {rentalChoiceLine(s.rental, currency)}
            </span>
          </span>
        </label>
      ))}
      {error && <p className="text-sm text-destructive">{error}</p>}
    </fieldset>
  );
}

function Stepper({
  label,
  hint,
  value,
  min,
  max,
  onChange,
  testId,
}: {
  label: string;
  hint: string;
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
  testId: string;
}) {
  return (
    <div className="flex items-center justify-between gap-4">
      <span>
        <span className="block font-medium">{label}</span>
        <span className="block text-xs text-muted-foreground">{hint}</span>
      </span>
      <span className="inline-flex items-center gap-1">
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="rounded-full"
          aria-label={`One fewer: ${label.toLowerCase()}`}
          disabled={value <= min}
          onClick={() => onChange(value - 1)}
        >
          <Minus aria-hidden />
        </Button>
        <output
          aria-live="polite"
          aria-label={label}
          className="w-10 text-center text-base font-semibold tabular-nums"
          data-testid={testId}
        >
          {value}
        </output>
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="rounded-full"
          aria-label={`One more: ${label.toLowerCase()}`}
          disabled={value >= max}
          onClick={() => onChange(value + 1)}
        >
          <Plus aria-hidden />
        </Button>
      </span>
    </div>
  );
}

function WhenStep({
  form,
  service,
  currency,
  today,
  latest,
  month,
  onMonth,
  closed,
  availability,
  count,
  guests,
  error,
  onChange,
  onRetry,
}: {
  form: UseFormReturn<RentalBookingFormValues, unknown, RentalBookingFormOutput>;
  service: RentalService;
  currency: string;
  today: string;
  latest: string;
  month: string;
  onMonth: (month: string) => void;
  closed: ClosedDate[];
  availability: Load<RentalAvailability>;
  count: number;
  guests: number;
  error: string | null;
  onChange: () => void;
  onRetry: () => void;
}) {
  const [picking, setPicking] = useState(false);
  const values = useWatch({ control: form.control });
  const rental = service.rental;
  const units = rentalUnits(rental);
  const unit = (values.unit ?? units[0]) as RentalPeriodUnit;
  const date = values.date ?? '';
  const startTime = values.startTime ?? '';
  const length = num(values.length);
  // Pick-up times for the longest choice: by the day when it is rented by the day.
  const times = pickupTimes(rental, units.includes('DAY') ? 'DAY' : 'HOUR');
  const lengths = units.flatMap((u) =>
    lengthChoices(rental, u, startTime).map((n) => ({
      value: `${u}:${n}`,
      label: lengthLabel(u, n),
    })),
  );
  const closedSet = new Set(closed.map((c) => c.date));
  const closedLine = closedDatesLine(closed);
  const back = returnLine(date, startTime, unit, length);
  const needed = itemsNeeded(guests, rental.guestsPerUnit);
  const maxGuests = rental.itemCount * rental.guestsPerUnit;
  const fieldErrors = form.formState.errors;

  function setNumber(name: 'count' | 'guests', value: number) {
    form.setValue(name, String(value), { shouldValidate: form.formState.isSubmitted });
  }

  return (
    <div className="grid gap-5">
      <div className="flex items-center justify-between gap-3 rounded-xl border px-3.5 py-3 text-sm">
        <span>
          <span className="block font-semibold">{service.name}</span>
          <span className="block text-xs text-muted-foreground">
            {rentalChoiceLine(rental, currency)}
          </span>
        </span>
        <button
          type="button"
          className="font-medium text-primary hover:underline"
          onClick={onChange}
        >
          Change
        </button>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="grid content-start gap-2">
          <span id="rental-date" className="text-sm font-medium">
            Pick-up date
          </span>
          <Popover open={picking} onOpenChange={setPicking}>
            <PopoverTrigger asChild>
              <Button
                type="button"
                variant="outline"
                aria-labelledby="rental-date rental-date-value"
                aria-invalid={fieldErrors.date ? true : undefined}
                className="w-full justify-start font-normal"
                data-testid="rental-date"
              >
                <CalendarIcon aria-hidden="true" />
                <span id="rental-date-value">{date ? formatLocalDate(date) : 'Pick a date'}</span>
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-auto p-0" align="start">
              <Calendar
                mode="single"
                selected={date ? toPickerDate(date) : undefined}
                month={toPickerDate(`${month}-01`)}
                onMonthChange={(value) => onMonth(fromPickerDate(value).slice(0, 7))}
                startMonth={toPickerDate(today)}
                endMonth={toPickerDate(latest)}
                disabled={(day: Date) => {
                  const d = fromPickerDate(day);
                  return d < today || d > latest || closedSet.has(d);
                }}
                modifiers={{ closed: closed.map((c) => toPickerDate(c.date)) }}
                modifiersClassNames={{ closed: 'line-through' }}
                onSelect={(day) => {
                  if (day) {
                    form.setValue('date', fromPickerDate(day), { shouldValidate: true });
                    setPicking(false);
                  }
                }}
              />
            </PopoverContent>
          </Popover>
          {fieldErrors.date?.message && (
            <p className="text-sm text-destructive">{fieldErrors.date.message}</p>
          )}
        </div>
        <FormSelect
          control={form.control}
          name="startTime"
          label="Pick-up time"
          placeholder="Pick a time"
          hint={`Every 30 min, ${openingHoursLabel(rental)}.`}
          options={times.map((t) => ({ value: t, label: t }))}
        />
        <div className="grid content-start gap-2">
          <span id="rental-length" className="text-sm font-medium">
            For
          </span>
          <Select
            value={`${unit}:${length}`}
            onValueChange={(value) => {
              const [u, n] = value.split(':');
              form.setValue('unit', u as RentalPeriodUnit);
              form.setValue('length', n ?? '1', { shouldValidate: true });
            }}
          >
            <SelectTrigger aria-labelledby="rental-length" data-testid="rental-length">
              <SelectValue placeholder="Pick how long" />
            </SelectTrigger>
            <SelectContent>
              {lengths.map((l) => (
                <SelectItem key={l.value} value={l.value}>
                  {l.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {fieldErrors.length?.message && (
            <p className="text-sm text-destructive">{fieldErrors.length.message}</p>
          )}
        </div>
      </div>
      {closedLine && <p className="-mt-2 text-xs text-muted-foreground">{closedLine}</p>}
      {back && (
        <p
          className="rounded-lg border bg-muted/40 px-3 py-2.5 text-sm"
          data-testid="rental-return"
        >
          {back}
        </p>
      )}

      <Stepper
        label="Guests"
        hint={`Up to ${rental.guestsPerUnit} per item`}
        value={guests}
        min={1}
        max={maxGuests}
        testId="rental-guests"
        onChange={(next) => {
          setNumber('guests', next);
          const need = itemsNeeded(next, rental.guestsPerUnit);
          if (count < need) setNumber('count', Math.min(need, rental.itemCount));
        }}
      />
      <Stepper
        label="Items"
        hint={`${guests} ${guests === 1 ? 'guest needs' : 'guests need'} at least ${needed}`}
        value={count}
        min={needed}
        max={rental.itemCount}
        testId="rental-count"
        onChange={(next) => setNumber('count', next)}
      />

      {date && startTime && (
        <FreeItems
          availability={availability}
          startTime={startTime}
          count={count}
          onRetry={onRetry}
        />
      )}
      {error && (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

function FreeItems({
  availability,
  startTime,
  count,
  onRetry,
}: {
  availability: Load<RentalAvailability>;
  startTime: string;
  count: number;
  onRetry: () => void;
}) {
  if (availability.state === 'loading') {
    return <p className="text-sm text-muted-foreground">Checking the free items…</p>;
  }
  if (availability.state === 'error') {
    return availability.message ? (
      <Notice tone="error">{availability.message}</Notice>
    ) : (
      <Retry onRetry={onRetry}>We could not check the free items.</Retry>
    );
  }
  const head = freeHeadline(availability.data.free, count);
  return (
    <section
      aria-label="Free items"
      className={cn(
        'grid gap-2 rounded-xl border p-3',
        head.fits ? 'border-success/30 bg-success-subtle' : 'border-warning/60 bg-warning-subtle',
      )}
      data-testid="rental-free"
    >
      <b className={cn('font-semibold', head.fits ? 'text-success-text' : 'text-warning-text')}>
        {head.text}
      </b>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {dayCards(availability.data, startTime).map((d) => (
          <div key={d.date} className="grid gap-1 rounded-lg border bg-background px-2.5 py-2">
            <span className="text-xs text-muted-foreground">{d.label}</span>
            <b className="font-semibold">{d.free}</b>
          </div>
        ))}
      </div>
      <span className="text-xs text-muted-foreground">
        The fewest free at any moment from pick-up to return, before this booking.
      </span>
    </section>
  );
}

function GuestStep({
  form,
}: {
  form: UseFormReturn<RentalBookingFormValues, unknown, RentalBookingFormOutput>;
}) {
  return (
    <div className="grid gap-5">
      <FieldSet>
        <legend className="sr-only">Guest</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            control={form.control}
            name="guestName"
            label="Name"
            autoComplete="off"
            required
          />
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

function ReviewStep({
  form,
  service,
  values,
  total,
  currency,
  save,
  onBack,
}: {
  form: UseFormReturn<RentalBookingFormValues, unknown, RentalBookingFormOutput>;
  service: RentalService;
  values: Partial<RentalBookingFormValues>;
  total: number;
  currency: string;
  save: Save;
  onBack: () => void;
}) {
  const rental = service.rental;
  const unit = values.unit ?? 'DAY';
  const length = num(values.length);
  const count = num(values.count);
  const back = returnOf(values.date ?? '', values.startTime ?? '', unit, length);
  const rate = (unit === 'HOUR' ? rental.hourlyPrice : rental.dailyPrice) ?? 0;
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
    ['Item', `${service.name} × ${count}`],
    ['Pick-up', `${formatLocalDate(values.date ?? '')} · ${values.startTime ?? ''}`],
    [
      'Return',
      back ? `${formatLocalDate(back.date)} · ${back.time} · ${lengthLabel(unit, length)}` : '',
    ],
    ...(rental.place ? ([['Where', rental.place]] as [string, string][]) : []),
    ['Guests', `${num(values.guests)} · ${guest}`],
    ['Came from', source],
    [
      'Price',
      `${count} × ${lengthLabel(unit, length)} × ${formatMoney(rate, currency)} = ${formatMoney(total, currency)}`,
    ],
  ];
  return (
    <div className="grid gap-5">
      <dl
        className="grid gap-x-4 gap-y-2.5 rounded-xl border p-4 text-sm sm:grid-cols-[120px_minmax(0,1fr)]"
        data-testid="booking-review"
      >
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd
              className={cn(
                'min-w-0 break-words',
                label === 'Price' && 'font-semibold tabular-nums',
              )}
            >
              {value}
            </dd>
          </div>
        ))}
      </dl>
      {rental.heldAtPickup && (
        <div className="flex gap-2.5 rounded-xl border border-rental-border bg-rental-subtle px-3.5 py-3 text-sm">
          <KeyRound aria-hidden className="mt-0.5 size-4 flex-none text-rental-text" />
          <span>
            <b className="font-semibold">Held at pick-up:</b> {rental.heldAtPickup}
            <span className="block text-xs text-muted-foreground">
              Tell the guest. Kumpas records no money for it.
            </span>
          </span>
        </div>
      )}
      <p className="text-sm text-muted-foreground">
        Confirmed at once, as for tours. Record a payment on the booking when the guest pays.
      </p>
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
              Change the time or items
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

function DoneStep({ booking }: { booking: BookingDetail }) {
  const r = booking.rental;
  return (
    <div
      className="mx-auto grid max-w-md gap-1 pb-2 text-center text-muted-foreground"
      role="status"
    >
      {r && (
        <p>
          {booking.guest.name}, {r.serviceName} × {r.count}, from {formatLocalDate(r.localDate)} at{' '}
          {r.localTime} to {formatLocalDate(r.returnDate)} at {r.returnTime}.
        </p>
      )}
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
