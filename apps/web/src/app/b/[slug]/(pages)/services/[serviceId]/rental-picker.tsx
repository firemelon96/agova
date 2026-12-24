'use client';

import {
  publicRentalAvailabilityResponseSchema,
  RENTAL_BOOKING_GUESTS_MAX,
  RENTAL_ITEMS_MAX,
  type PublicRental,
  type PublicRentalAvailabilityResponse,
} from '@agova/validation';
import { CalendarIcon, Minus, Plus } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { apiError, apiRequest } from '@/lib/api-client';
import { formatLocalDate } from '@/lib/departures';
import { fromPickerDate, toPickerDate } from '@/lib/public-dates';
import {
  fitPick,
  isComplete,
  onlineFreeLine,
  pickLengths,
  pickPrice,
  pickQuery,
  readPick,
  type RentalPick,
} from '@/lib/public-rental';
import {
  guestsLabel,
  itemsNeeded,
  lengthLabel,
  pickupTimes,
  rentalUnits,
  returnLine,
} from '@/lib/rental-booking';
import { formatMoney } from '@/lib/services';
import { LoadRefused, useLoad } from '@/lib/use-load';
import { cn } from '@/lib/utils';

interface RentalPickerProps {
  slug: string;
  businessName: string;
  currency: string;
  rental: PublicRental;
  today: string;
  /** The last date open for booking. */
  last: string;
  /** `/b/<slug>`, or the widget's. */
  home: string;
}

/**
 * When and how many (RentalGuest board): what is free is checked as the guest picks, and the price
 * follows with the API's own rules. The choices stay in the page's address, so coming back from
 * the booking form finds them again.
 */
export function RentalPicker({
  slug,
  businessName,
  currency,
  rental,
  today,
  last,
  home,
}: RentalPickerProps) {
  const query = useSearchParams();
  const [pick, setPick] = useState(() => readPick(Object.fromEntries(query), rental, today, last));
  const [picking, setPicking] = useState(false);
  const [attempt, setAttempt] = useState(0);

  function change(next: Partial<RentalPick>) {
    const fitted = fitPick(rental, { ...pick, ...next });
    setPick(fitted);
    window.history.replaceState(null, '', `?${pickQuery(fitted)}`);
  }

  const { date, startTime, unit, length, guests, count } = pick;
  const complete = isComplete(pick);
  const availability = useLoad<PublicRentalAvailabilityResponse['availability']>(
    complete ? `${date}|${startTime}|${unit}|${length}|${attempt}` : null,
    async () => {
      const params = new URLSearchParams({
        date: date ?? '',
        startTime: startTime ?? '',
        unit,
        length: String(length),
      });
      const res = await apiRequest(
        `/api/v1/public/organizations/${encodeURIComponent(slug)}/rentals/${encodeURIComponent(rental.id)}/availability?${params}`,
        'GET',
      );
      if (!res.ok) {
        if (res.status < 500) throw new LoadRefused((await apiError(res)).message);
        throw new Error('availability');
      }
      return publicRentalAvailabilityResponseSchema.parse(await res.json()).availability;
    },
  );

  const units = rentalUnits(rental);
  const back = complete ? returnLine(pick.date, pick.startTime, unit, length) : null;
  const needed = itemsNeeded(guests, rental.guestsPerUnit);
  const most =
    complete && availability.state === 'ok'
      ? Math.max(1, availability.data.onlineFree)
      : RENTAL_ITEMS_MAX;
  const free =
    complete && availability.state === 'ok'
      ? onlineFreeLine(availability.data, count, businessName)
      : null;
  const quote = pickPrice(rental, pick);
  const heading = 'text-base font-semibold tracking-tight';

  return (
    <div className="grid min-w-0 gap-6" data-testid="rental-picker">
      <section aria-labelledby="when-heading" className="grid gap-3">
        <h3 id="when-heading" className={heading}>
          When
        </h3>
        {units.length > 1 && (
          <fieldset className="grid grid-cols-2 gap-2">
            <legend className="sr-only">Rent by</legend>
            {(['DAY', 'HOUR'] as const).map((u) => (
              <label
                key={u}
                className="flex cursor-pointer items-start gap-2.5 rounded-lg border bg-card p-3 text-sm has-checked:border-primary has-checked:bg-accent/40 has-focus-visible:ring-[3px] has-focus-visible:ring-ring/50"
              >
                <input
                  type="radio"
                  name="unit"
                  checked={unit === u}
                  onChange={() => change({ unit: u, length: 0 })}
                  className="mt-0.5 size-4 accent-primary"
                />
                <span className="grid gap-0.5">
                  <span className="font-medium">{u === 'DAY' ? 'By the day' : 'By the hour'}</span>
                  <span className="text-xs text-muted-foreground">
                    {formatMoney(
                      (u === 'DAY' ? rental.dailyPrice : rental.hourlyPrice) ?? 0,
                      currency,
                    )}{' '}
                    {u === 'DAY' ? 'per day' : 'per hour'}
                  </span>
                </span>
              </label>
            ))}
          </fieldset>
        )}
        <div className="grid gap-1.5">
          <span id="pickup-date" className="text-sm font-medium">
            Pick-up date
          </span>
          <Popover open={picking} onOpenChange={setPicking}>
            <PopoverTrigger asChild>
              <Button
                type="button"
                variant="outline"
                size="lg"
                aria-labelledby="pickup-date pickup-date-value"
                className="h-11 w-full justify-between border-input bg-transparent px-3 text-base font-normal md:text-sm"
                data-testid="pickup-date"
              >
                <span id="pickup-date-value">{date ? formatLocalDate(date) : 'Pick a date'}</span>
                <CalendarIcon aria-hidden="true" />
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-auto p-0" align="start">
              <Calendar
                mode="single"
                selected={date ? toPickerDate(date) : undefined}
                defaultMonth={toPickerDate(date ?? today)}
                startMonth={toPickerDate(today)}
                endMonth={toPickerDate(last)}
                disabled={[
                  { before: toPickerDate(today) },
                  { after: toPickerDate(last) },
                  ...rental.closedDates.map(toPickerDate),
                ]}
                modifiers={{ closed: rental.closedDates.map(toPickerDate) }}
                modifiersClassNames={{ closed: 'line-through' }}
                onSelect={(day) => {
                  if (!day) return;
                  setPicking(false);
                  change({ date: fromPickerDate(day) });
                }}
              />
              {rental.closedDates.length > 0 && (
                <p className="max-w-64 px-3 pb-3 text-xs text-muted-foreground">
                  No pick-ups on struck-through dates.
                </p>
              )}
            </PopoverContent>
          </Popover>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="grid gap-1.5">
            <span id="pickup-time" className="text-sm font-medium">
              Pick-up time
            </span>
            <Select value={startTime ?? ''} onValueChange={(value) => change({ startTime: value })}>
              <SelectTrigger
                aria-labelledby="pickup-time"
                className="w-full data-[size=default]:h-11"
                data-testid="pickup-time"
              >
                <SelectValue placeholder="Pick a time" />
              </SelectTrigger>
              <SelectContent>
                {pickupTimes(rental, unit).map((time) => (
                  <SelectItem key={time} value={time}>
                    {time}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-1.5">
            <span id="rental-length" className="text-sm font-medium">
              For
            </span>
            <Select
              value={String(length)}
              onValueChange={(value) => change({ length: Number(value) })}
            >
              <SelectTrigger
                aria-labelledby="rental-length"
                className="w-full data-[size=default]:h-11"
                data-testid="rental-length"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {pickLengths(rental, pick).map((n) => (
                  <SelectItem key={n} value={String(n)}>
                    {lengthLabel(unit, n)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        {back && (
          <p className="rounded-lg border bg-card px-3 py-2.5 text-sm" data-testid="rental-return">
            {back}
          </p>
        )}
      </section>

      <section aria-labelledby="many-heading" className="grid gap-3">
        <h3 id="many-heading" className={heading}>
          How many
        </h3>
        <Stepper
          label="Guests"
          hint={`Each takes ${rental.guestsPerUnit}`}
          value={guests}
          min={1}
          max={Math.min(RENTAL_BOOKING_GUESTS_MAX, most * rental.guestsPerUnit)}
          onChange={(next) => change({ guests: next })}
          testId="rental-guests"
        />
        <Stepper
          label="How many to rent"
          hint={`${guestsLabel(guests)} ${guests === 1 ? 'needs' : 'need'} at least ${needed}`}
          value={count}
          min={needed}
          max={most}
          onChange={(next) => change({ count: next })}
          testId="rental-count"
        />
        <div role="status" data-testid="rental-free">
          {!complete ? (
            <p className="text-sm text-muted-foreground">
              Pick a date and time to see how many are free.
            </p>
          ) : availability.state === 'loading' ? (
            <p className="text-sm text-muted-foreground">Checking what is free…</p>
          ) : (
            <p
              className={cn(
                'rounded-lg border px-3 py-2.5 text-sm font-medium break-words',
                free?.fits
                  ? 'border-success/30 bg-success-subtle text-success-text'
                  : 'border-warning/60 bg-warning-subtle text-warning-text',
              )}
            >
              {free
                ? free.text
                : (availability.state === 'error' && availability.message) ||
                  'We could not check what is free.'}
            </p>
          )}
        </div>
        {complete && availability.state === 'error' && !availability.message && (
          <Button type="button" variant="outline" onClick={() => setAttempt((n) => n + 1)}>
            Try again
          </Button>
        )}
      </section>

      <section
        aria-label="Price"
        className="grid gap-2 rounded-xl border bg-card p-4 text-sm text-card-foreground"
      >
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
          </>
        ) : (
          <p className="text-destructive-text">{quote.message}</p>
        )}
        {free?.fits && quote.ok ? (
          <Button asChild size="lg" className="mt-2 w-full">
            <Link href={`${home}/book?rental=${rental.id}&${pickQuery(pick)}`}>Book</Link>
          </Button>
        ) : (
          <Button type="button" size="lg" className="mt-2 w-full" disabled>
            Book
          </Button>
        )}
      </section>
    </div>
  );
}

/** A count with − and + buttons, 44 px to tap. */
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
    <div role="group" aria-label={label} className="flex items-center justify-between gap-3">
      <span className="grid text-sm">
        <span className="font-medium">{label}</span>
        <span className="text-xs text-muted-foreground">{hint}</span>
      </span>
      <span className="inline-flex items-center gap-1">
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="size-11 rounded-full"
          aria-label={`One fewer: ${label}`}
          disabled={value <= min}
          onClick={() => onChange(value - 1)}
        >
          <Minus aria-hidden="true" />
        </Button>
        <output
          aria-live="polite"
          aria-label={label}
          className="w-9 text-center text-base font-semibold tabular-nums"
          data-testid={testId}
        >
          {value}
        </output>
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="size-11 rounded-full"
          aria-label={`One more: ${label}`}
          disabled={value >= max}
          onClick={() => onChange(value + 1)}
        >
          <Plus aria-hidden="true" />
        </Button>
      </span>
    </div>
  );
}
