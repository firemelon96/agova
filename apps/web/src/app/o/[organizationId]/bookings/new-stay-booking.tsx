'use client';

import { depositFor, priceStay } from '@agova/booking';
import {
  bookingResponseSchema,
  emptyStayBookingForm,
  minuteToTimeInput,
  nightsBetween,
  servicesResponseSchema,
  STAY_NIGHTS_MAX,
  stayAvailabilityResponseSchema,
  stayBookingFormSchema,
  type BookingDetail,
  type BookingPrice,
  type Service,
  type StayAvailability,
  type StayBookingFormOutput,
  type StayBookingFormValues,
} from '@agova/validation';
import { zodResolver } from '@hookform/resolvers/zod';
import { BedDouble, Check } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useForm, useWatch, type UseFormReturn } from 'react-hook-form';
import { DayPicker } from '@/components/day-picker';
import { FormTextarea } from '@/components/form-textarea';
import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { shortMoney } from '@/lib/accommodation';
import { apiError, apiRequest } from '@/lib/api-client';
import { sourceLabel, type BOOKING_SOURCES } from '@/lib/bookings';
import { addDays, formatLocalDate } from '@/lib/departures';
import { notify } from '@/lib/notify';
import {
  checkInLine,
  checkOutFor,
  checkOutLine,
  groupedRows,
  nightName,
  nightRows,
  nightsLabel,
  refundTerms,
  STAY_BOOKING_STEPS,
  stayChoiceLine,
  nightFreeLabel,
  stayFreeHeadline,
  stayName,
  stayPartyLabel,
  stayStepCounter,
  type StayBookingStepId,
  type StayPriceRow,
} from '@/lib/stay-booking';
import { LoadRefused, useLoad, type Load } from '@/lib/use-load';
import { cn } from '@/lib/utils';
import { CHOICE, CHOSEN, GuestStep, Retry, StepList, Stepper } from './booking-flow-parts';

type StayListing = Service & { accommodation: NonNullable<Service['accommodation']> };

interface FlowProps {
  organizationId: string;
  currency: string;
  today: string;
  latest: string;
  /** The check-in date to start on, as a day's New booking does. */
  date?: string | undefined;
  /** The listing to book, as "New booking" on its page does: the steps start on its nights. */
  serviceId?: string | undefined;
  onClose: () => void;
  /** Called with the booking as soon as it is saved. */
  onCreated?: (booking: BookingDetail) => void;
}

/** The steps of a staff stay in a dialog, opened on a date; null closes it (ADR-0022). */
export function NewStayBookingDialog({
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
          <NewStayBookingFlow {...props} date={date} onClose={() => onOpenChange(false)} />
        )}
      </DialogContent>
    </Dialog>
  );
}

/** The steps; "Add another" starts them again, with a new idempotency key. */
export function NewStayBookingFlow(props: FlowProps) {
  const [round, setRound] = useState(0);
  return <Flow key={round} {...props} onAnother={() => setRound((n) => n + 1)} />;
}

const base = (organizationId: string) =>
  `/api/v1/organizations/${encodeURIComponent(organizationId)}` as const;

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
  date: initialDate,
  serviceId: initialService,
  onClose,
  onCreated,
  onAnother,
}: FlowProps & { onAnother: () => void }) {
  const [step, setStep] = useState<StayBookingStepId | 'done'>(initialService ? 'nights' : 'room');
  const [attempt, setAttempt] = useState(0);
  const [stepError, setStepError] = useState<string | null>(null);
  const [save, setSave] = useState<Save>({ state: 'idle' });
  const [done, setDone] = useState<BookingDetail | null>(null);
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const form = useForm<StayBookingFormValues, unknown, StayBookingFormOutput>({
    resolver: zodResolver(stayBookingFormSchema),
    mode: 'onTouched',
    defaultValues: {
      ...emptyStayBookingForm(idempotencyKey, initialService),
      checkIn: initialDate ?? '',
    },
  });
  const values = useWatch({ control: form.control });

  const services = useLoad(`services|${attempt}`, async () => {
    const res = await apiRequest(`${base(organizationId)}/services`, 'GET');
    const parsed = res.ok && servicesResponseSchema.safeParse(await res.json());
    if (!parsed || !parsed.success) throw new Error('services');
    return parsed.data.services
      .filter((s): s is StayListing => s.accommodation !== null && s.status !== 'ARCHIVED')
      .sort((a, b) => a.name.localeCompare(b.name));
  });
  const service =
    services.state === 'ok' ? (services.data.find((s) => s.id === values.serviceId) ?? null) : null;

  const checkIn = values.checkIn ?? '';
  // Until one is picked: the shortest stay from the check-in.
  const checkOut =
    values.checkOut ||
    (service && checkIn ? checkOutFor(checkIn, '', service.accommodation.minNights) : '');
  const rooms = num(values.rooms);
  const adults = num(values.adults);
  const children = num(values.children);
  const ready = service !== null && checkIn !== '' && checkOut !== '' && step !== 'room';
  const availability = useLoad<StayAvailability>(
    ready ? `free|${service.id}|${checkIn}|${checkOut}|${attempt}` : null,
    async () => {
      if (!service) throw new Error('none');
      const query = new URLSearchParams({ checkIn, checkOut });
      const res = await apiRequest(
        `${base(organizationId)}/services/${encodeURIComponent(service.id)}/stay-availability?${query}`,
        'GET',
      );
      if (!res.ok) {
        if (res.status >= 400 && res.status < 500)
          throw new LoadRefused((await apiError(res)).message);
        throw new Error('availability');
      }
      const parsed = stayAvailabilityResponseSchema.safeParse(await res.json());
      if (!parsed.success) throw new Error('availability');
      return parsed.data.availability;
    },
  );

  const quote =
    service && checkIn !== '' && checkOut !== ''
      ? priceStay(
          { name: service.name, ...service.accommodation },
          { checkIn, checkOut, rooms, adults, children },
        )
      : null;

  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, [step]);

  function go(next: StayBookingStepId | 'done') {
    setStepError(null);
    if (next !== 'done') setSave((s) => (s.state === 'saving' ? s : { state: 'idle' }));
    setStep(next);
  }

  function pickRoom(next: StayListing) {
    form.setValue('serviceId', next.id);
    form.setValue('checkOut', '');
    form.setValue('rooms', '1');
    form.setValue('adults', '1');
    form.setValue('children', '0');
    go('nights');
  }

  async function onContinue() {
    if (step === 'room') {
      if (service) go('nights');
      else setStepError('Pick a room.');
    } else if (step === 'nights') {
      form.setValue('checkOut', checkOut);
      const ok = await form.trigger(['checkIn', 'checkOut', 'rooms', 'adults', 'children']);
      if (!ok) return;
      if (quote && !quote.ok) {
        setStepError(quote.message);
        return;
      }
      if (availability.state !== 'ok') {
        setStepError(
          availability.state === 'error' && availability.message
            ? availability.message
            : 'Wait for the free rooms to be checked.',
        );
        return;
      }
      const head = stayFreeHeadline(availability.data, rooms, isHouse(service));
      if (!head.fits) {
        setStepError(`${head.text}.`);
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

  async function onSubmit(request: StayBookingFormOutput) {
    setSave({ state: 'saving' });
    let res: Response;
    try {
      res = await apiRequest(`${base(organizationId)}/bookings/stays`, 'POST', request);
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
    if (errors.checkIn || errors.checkOut || errors.rooms || errors.adults || errors.children) {
      go('nights');
    } else if (errors.notes) {
      go('review');
    } else {
      go('guest');
    }
  });
  const index =
    step === 'done'
      ? STAY_BOOKING_STEPS.length - 1
      : STAY_BOOKING_STEPS.findIndex((s) => s.id === step);
  const subtitle =
    step === 'room'
      ? `${stayStepCounter('room')} Pick what the guest is staying in.`
      : step === 'nights'
        ? `${stayStepCounter('nights')} Checked against the bookings just now.`
        : step === 'guest'
          ? `${stayStepCounter('guest')} Who is staying.`
          : step === 'review'
            ? `${stayStepCounter('review')} Check it with the guest.`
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
      aria-label="New booking: accommodation"
    >
      <DialogHeader>
        <div className="flex items-start gap-3">
          <span
            aria-hidden="true"
            className="grid size-9 flex-none place-items-center rounded-lg border border-stay-border bg-stay-subtle text-stay-text"
          >
            <BedDouble className="size-[18px]" />
          </span>
          <div className="grid gap-0.5 text-left">
            <DialogTitle>New booking: accommodation</DialogTitle>
            <DialogDescription>{subtitle}</DialogDescription>
          </div>
        </div>
      </DialogHeader>
      {step !== 'done' && <StepList steps={STAY_BOOKING_STEPS} index={index} />}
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
          {STAY_BOOKING_STEPS[index]!.title}
        </h3>
      )}

      {step === 'room' && (
        <RoomStep
          services={services}
          currency={currency}
          selected={values.serviceId ?? ''}
          error={stepError}
          onPick={pickRoom}
          onRetry={() => setAttempt((n) => n + 1)}
        />
      )}
      {step === 'nights' && services.state === 'loading' && (
        <p className="text-sm text-muted-foreground">Loading…</p>
      )}
      {step === 'nights' && services.state === 'error' && (
        <Retry onRetry={() => setAttempt((n) => n + 1)}>We could not load the rooms.</Retry>
      )}
      {step === 'nights' && services.state === 'ok' && !service && (
        <Notice tone="info">
          This cannot be booked.{' '}
          <button type="button" className="underline" onClick={() => go('room')}>
            Pick another
          </button>
        </Notice>
      )}
      {step === 'nights' && service && (
        <NightsStep
          form={form}
          service={service}
          currency={currency}
          today={today}
          latest={latest}
          stay={{ checkIn, checkOut, rooms, adults, children }}
          price={quote?.ok ? quote.price : null}
          problem={quote && !quote.ok ? quote.message : null}
          availability={availability}
          error={stepError}
          onClearError={() => setStepError(null)}
          onChange={() => go('room')}
          onRetry={() => setAttempt((n) => n + 1)}
        />
      )}
      {step === 'guest' && <GuestStep control={form.control} />}
      {step === 'review' && service && quote?.ok && (
        <ReviewStep
          form={form}
          service={service}
          stay={{ checkIn, checkOut, rooms, adults, children }}
          values={values}
          price={quote.price}
          currency={currency}
          save={save}
          onBack={() => {
            setAttempt((n) => n + 1);
            go('nights');
          }}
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
                onClick={() => go(STAY_BOOKING_STEPS[index - 1]!.id)}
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

interface StayPick {
  checkIn: string;
  checkOut: string;
  rooms: number;
  adults: number;
  children: number;
}

function RoomStep({
  services,
  currency,
  selected,
  error,
  onPick,
  onRetry,
}: {
  services: Load<StayListing[]>;
  currency: string;
  selected: string;
  error: string | null;
  onPick: (service: StayListing) => void;
  onRetry: () => void;
}) {
  if (services.state === 'loading')
    return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (services.state === 'error') {
    return <Retry onRetry={onRetry}>We could not load the rooms.</Retry>;
  }
  if (services.data.length === 0) {
    return <Notice tone="info">There are no rooms to book. Add one in Services.</Notice>;
  }
  return (
    <fieldset className="grid gap-2">
      <legend className="sr-only">Room</legend>
      {services.data.map((s) => (
        <label key={s.id} className={cn(CHOICE, 'cursor-pointer', selected === s.id && CHOSEN)}>
          <input
            type="radio"
            name="room"
            className="mt-1 accent-primary"
            checked={selected === s.id}
            onChange={() => onPick(s)}
          />
          <span className="grid gap-0.5">
            <span className="font-semibold">{s.name}</span>
            <span className="text-xs text-muted-foreground">
              {stayChoiceLine(s.accommodation, currency)}
            </span>
          </span>
        </label>
      ))}
      {error && <p className="text-sm text-destructive">{error}</p>}
    </fieldset>
  );
}

/** More nights than this are priced together, and their cards scroll. */
const NIGHTS_LISTED = 7;

function NightsStep({
  form,
  service,
  currency,
  today,
  latest,
  stay,
  price,
  problem,
  availability,
  error,
  onClearError,
  onChange,
  onRetry,
}: {
  form: UseFormReturn<StayBookingFormValues, unknown, StayBookingFormOutput>;
  service: StayListing;
  currency: string;
  today: string;
  latest: string;
  stay: StayPick;
  price: BookingPrice | null;
  /** Why the stay can't be priced, such as too many guests. */
  problem: string | null;
  availability: Load<StayAvailability>;
  error: string | null;
  onClearError: () => void;
  onChange: () => void;
  onRetry: () => void;
}) {
  const a = service.accommodation;
  const { checkIn, checkOut, rooms, adults, children } = stay;
  const { errors } = form.formState;
  const free = availability.state === 'ok' ? availability.data.free : a.roomCount;
  const most = rooms * a.guestsPerRoom;
  const nights = checkIn && checkOut ? nightsBetween(checkIn, checkOut) : 0;

  function set(name: 'checkIn' | 'checkOut' | 'rooms' | 'adults' | 'children', value: string) {
    form.setValue(name, value, { shouldValidate: form.formState.isSubmitted });
    onClearError();
  }

  return (
    <div className="grid gap-5">
      <div className="flex items-center justify-between gap-3 rounded-xl border px-3.5 py-3 text-sm">
        <span>
          <span className="block font-semibold">{service.name}</span>
          <span className="block text-xs text-muted-foreground">{stayChoiceLine(a, currency)}</span>
        </span>
        <button
          type="button"
          className="font-medium text-primary hover:underline"
          onClick={onChange}
        >
          Change
        </button>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="grid content-start gap-2">
          <span aria-hidden="true" className="text-sm font-medium">
            Check-in
          </span>
          <DayPicker
            label="Check-in"
            value={checkIn}
            first={today}
            last={latest}
            onPick={(date) => {
              set('checkIn', date);
              set('checkOut', checkOutFor(date, checkOut, a.minNights));
            }}
          />
          <p className="text-xs text-muted-foreground">
            {errors.checkIn?.message ?? `From ${minuteToTimeInput(a.checkInMinute)}`}
          </p>
        </div>
        {checkIn !== '' && (
          <div className="grid content-start gap-2">
            <span aria-hidden="true" className="text-sm font-medium">
              Check-out
            </span>
            <DayPicker
              label="Check-out"
              value={checkOut}
              first={addDays(checkIn, a.minNights)}
              last={addDays(checkIn, STAY_NIGHTS_MAX)}
              onPick={(date) => set('checkOut', date)}
            />
            <p className="text-xs text-muted-foreground" data-testid="stay-nights">
              By {minuteToTimeInput(a.checkOutMinute)} · {nightsLabel(nights)}
            </p>
          </div>
        )}
      </div>

      {checkIn !== '' && (
        <FreeRooms
          availability={availability}
          rooms={rooms}
          house={isHouse(service)}
          onRetry={onRetry}
        />
      )}

      {a.roomCount > 1 && (
        <Stepper
          label="Rooms"
          hint={`${free === 1 ? 'Only 1 is' : `${free} are`} free for the whole stay`}
          value={rooms}
          min={1}
          max={Math.max(1, free)}
          testId="stay-rooms"
          onChange={(next) => set('rooms', String(next))}
        />
      )}
      <Stepper
        label="Adults"
        hint={`12 and up. ${rooms * a.adultsIncluded} ${rooms * a.adultsIncluded === 1 ? 'is' : 'are'} included`}
        value={adults}
        min={1}
        max={Math.max(1, most - children)}
        testId="stay-adults"
        onChange={(next) => set('adults', String(next))}
      />
      <Stepper
        label="Children"
        hint="2 to 11, free. Don’t count infants under 2."
        value={children}
        min={0}
        max={Math.max(0, most - adults)}
        testId="stay-children"
        onChange={(next) => set('children', String(next))}
      />

      {price && (
        <section
          aria-label="Price"
          className="grid gap-2 rounded-xl border p-4 text-sm"
          data-testid="stay-price"
        >
          <h4 className="font-semibold">Price</h4>
          <PriceRows
            rows={
              nights > NIGHTS_LISTED
                ? groupedRows(price.lines, currency)
                : nightRows(price.lines, currency)
            }
            total={price.totalAmount}
            currency={currency}
          />
        </section>
      )}
      {(error ?? problem) && (
        <p className="text-sm text-destructive" role="alert">
          {error ?? problem}
        </p>
      )}
    </div>
  );
}

/** What the nights cost and the total; the season's name is for staff. */
function PriceRows({
  rows,
  total,
  currency,
}: {
  rows: StayPriceRow[];
  total: number;
  currency: string;
}) {
  return (
    <dl className="grid gap-2 tabular-nums">
      {rows.map((row) => (
        <div key={`${row.label}|${row.season ?? ''}`} className="flex justify-between gap-4">
          <dt>
            {row.label}
            {row.season && <span className="text-muted-foreground"> · {row.season}</span>}
          </dt>
          <dd>{shortMoney(row.amount, currency)}</dd>
        </div>
      ))}
      <div className="flex justify-between gap-4 border-t pt-2 font-semibold">
        <dt>Total</dt>
        <dd data-testid="stay-total">{shortMoney(total, currency)}</dd>
      </div>
    </dl>
  );
}

const isHouse = (service: StayListing | null) =>
  service?.accommodation.details.placeType === 'HOUSE';

function FreeRooms({
  availability,
  rooms,
  house,
  onRetry,
}: {
  availability: Load<StayAvailability>;
  rooms: number;
  house: boolean;
  onRetry: () => void;
}) {
  if (availability.state === 'loading') {
    return <p className="text-sm text-muted-foreground">Checking the free rooms…</p>;
  }
  if (availability.state === 'error') {
    return availability.message ? (
      <Notice tone="error">{availability.message}</Notice>
    ) : (
      <Retry onRetry={onRetry}>We could not check the free rooms.</Retry>
    );
  }
  const { nights, roomCount } = availability.data;
  const head = stayFreeHeadline(availability.data, rooms, house);
  return (
    <section
      aria-label="Free rooms"
      className={cn(
        'grid gap-2 rounded-xl border p-3',
        head.fits ? 'border-success/30 bg-success-subtle' : 'border-warning/60 bg-warning-subtle',
      )}
      data-testid="stay-free"
    >
      <b className={cn('font-semibold', head.fits ? 'text-success-text' : 'text-warning-text')}>
        {head.text}
      </b>
      <div className="grid max-h-52 grid-cols-2 gap-2 overflow-y-auto sm:grid-cols-3">
        {nights.map((n) => (
          <div key={n.night} className="grid gap-1 rounded-lg border bg-background px-2.5 py-2">
            <span className="text-xs text-muted-foreground">
              Night of {nightName(n.night, nights.length > NIGHTS_LISTED)}
            </span>
            <b className="font-semibold">{nightFreeLabel(n, roomCount, house)}</b>
          </div>
        ))}
      </div>
    </section>
  );
}

function ReviewStep({
  form,
  service,
  stay,
  values,
  price,
  currency,
  save,
  onBack,
}: {
  form: UseFormReturn<StayBookingFormValues, unknown, StayBookingFormOutput>;
  service: StayListing;
  stay: StayPick;
  values: Partial<StayBookingFormValues>;
  price: BookingPrice;
  currency: string;
  save: Save;
  onBack: () => void;
}) {
  const a = service.accommodation;
  const guest = [values.guestName, values.guestPhone, values.guestEmail]
    .map((v) => v?.trim())
    .filter(Boolean)
    .join(' · ');
  const source = values.source
    ? [sourceLabel(values.source as (typeof BOOKING_SOURCES)[number]), values.sourceNote?.trim()]
        .filter(Boolean)
        .join(' · ')
    : '';
  const terms = refundTerms(service.depositPercent === null ? null : a.refundDays);
  const rows: [string, string][] = [
    ['Room', stayName({ serviceName: service.name, rooms: stay.rooms })],
    ['Check-in', checkInLine(stay.checkIn, a.checkInMinute)],
    ['Check-out', checkOutLine(stay.checkOut, a.checkOutMinute)],
    ['Guests', `${stayPartyLabel(stay)} · ${guest}`],
    ['Came from', source],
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
            <dd className="min-w-0 break-words">{value}</dd>
          </div>
        ))}
      </dl>
      <section aria-label="Price" className="grid gap-2 rounded-xl border p-4 text-sm">
        <h4 className="font-semibold">Price</h4>
        <PriceRows
          rows={groupedRows(price.lines, currency)}
          total={price.totalAmount}
          currency={currency}
        />
        {service.depositPercent !== null && (
          <p className="flex justify-between gap-4 text-muted-foreground tabular-nums">
            <span>Deposit, {service.depositPercent}%</span>
            <span>
              {shortMoney(depositFor(price.priceAmount, service.depositPercent) ?? 0, currency)}
            </span>
          </p>
        )}
      </section>
      <p className="text-sm text-muted-foreground">
        Confirmed at once, as for tours. Record a payment on the booking when the guest pays.
        {terms && ` ${terms}`}
      </p>
      <p className="rounded-xl border border-warning/60 bg-warning-subtle px-3.5 py-3 text-sm text-warning-text">
        Do you also sell this room on Airbnb, Agoda or Booking.com? Close it there for these nights.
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
              Change the nights or rooms
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

function DoneStep({ booking }: { booking: BookingDetail }) {
  const s = booking.stay;
  return (
    <div
      className="mx-auto grid max-w-md gap-1 pb-2 text-center text-muted-foreground"
      role="status"
    >
      {s && (
        <p>
          {booking.guest.name}, {stayName(s)}, {nightsLabel(s.nights)} from{' '}
          {formatLocalDate(s.checkIn)} to {formatLocalDate(s.checkOut)}.
        </p>
      )}
    </div>
  );
}
