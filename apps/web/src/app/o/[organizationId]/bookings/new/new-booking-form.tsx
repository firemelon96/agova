'use client';

import { priceBooking } from '@agova/booking';
import {
  bookingFormSchema,
  bookingResponseSchema,
  emptyBookingForm,
  parseMoneyInput,
  type BookingFormOutput,
  type BookingDetail,
  type BookingFormValues,
  departureKey,
} from '@agova/validation';
import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { FormField } from '@/components/form-field';
import { FormSelect } from '@/components/form-select';
import { FormTextarea } from '@/components/form-textarea';
import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import { FieldLegend, FieldSet } from '@/components/ui/field';
import { notify } from '@/lib/notify';
import { API_GENERIC_ERROR, apiErrorMessage, apiRequest } from '@/lib/api-client';
import { BOOKING_SOURCES, sourceLabel, type BookableDeparture } from '@/lib/bookings';
import { departureTimeLabel } from '@/lib/departures';
import { formatMoney } from '@/lib/services';

interface NewBookingFormProps {
  organizationId: string;
  currency: string;
  departures: BookableDeparture[];
  /** Preselected departure as departureKey names it, or ''. */
  departureKey: string;
  /** Called with the new booking instead of opening its page (the calendar's dialog). */
  onCreated?: (booking: BookingDetail) => void;
}

function count(value: string): number {
  return /^\d{1,3}$/.test(value.trim()) ? Number(value) : 0;
}

/**
 * The staff booking form (ADR-0004). The total is worked out as staff type, with the same rules
 * the API uses (packages/booking); the API's price is the one saved.
 */
export function NewBookingForm({
  organizationId,
  currency,
  departures,
  departureKey: preselected,
  onCreated,
}: NewBookingFormProps) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  // One key per booking this form makes: a retry after a lost response returns the same booking.
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const form = useForm<BookingFormValues, unknown, BookingFormOutput>({
    resolver: zodResolver(bookingFormSchema),
    defaultValues: emptyBookingForm(idempotencyKey, preselected),
  });
  const pending = form.formState.isSubmitting;
  const values = useWatch({ control: form.control });
  const selected = departures.find((d) => departureKey(d.departure) === values.departure);
  const offersPrivate = selected?.service.privatePrice != null;

  const party = {
    adults: count(values.adults ?? ''),
    children: count(values.children ?? ''),
    infants: count(values.infants ?? ''),
    isPrivate: offersPrivate && values.isPrivate === true,
  };
  const overrideAmount = values.override ? parseMoneyInput(values.overrideAmount ?? '') : null;
  const quote = selected
    ? priceBooking(
        selected.service,
        party,
        typeof overrideAmount === 'number'
          ? { amount: overrideAmount, reason: values.overrideReason ?? '' }
          : undefined,
      )
    : null;
  const people = party.adults + party.children + party.infants;
  const seatsWarning =
    selected && !party.isPrivate && people > selected.departure.seatsLeft
      ? `Only ${selected.departure.seatsLeft} seats are left.`
      : selected && party.isPrivate && people > selected.departure.capacity
        ? `This departure has ${selected.departure.capacity} seats.`
        : null;

  async function onSubmit(request: BookingFormOutput) {
    setError(null);
    try {
      const res = await apiRequest(`/api/v1/organizations/${organizationId}/bookings`, 'POST', {
        ...request,
        isPrivate: offersPrivate && request.isPrivate,
      });
      if (!res.ok) {
        setError(await apiErrorMessage(res));
        return;
      }
      const parsed = bookingResponseSchema.safeParse(await res.json());
      if (!parsed.success) {
        setError(API_GENERIC_ERROR);
        return;
      }
      notify.success(`Booking added. Reference ${parsed.data.booking.reference}.`);
      if (onCreated) onCreated(parsed.data.booking);
      else router.push(`/o/${organizationId}/bookings/${parsed.data.booking.id}`);
    } catch {
      notify.networkError();
    }
  }

  return (
    <form
      method="post"
      noValidate
      onSubmit={(e) => void form.handleSubmit(onSubmit)(e)}
      aria-busy={pending}
      className="grid gap-6"
    >
      <FormSelect
        control={form.control}
        name="departure"
        label="Departure"
        placeholder="Pick a departure"
        required
        options={departures.map(({ departure: d }) => ({
          value: departureKey(d),
          label: `${departureTimeLabel(d)} · ${d.serviceName} · ${d.seatsLeft} of ${d.capacity} seats left`,
        }))}
      />

      <FieldSet>
        <FieldLegend variant="label">Party</FieldLegend>
        <div className="grid grid-cols-3 gap-3">
          <FormField control={form.control} name="adults" label="Adults" inputMode="numeric" />
          <FormField control={form.control} name="children" label="Children" inputMode="numeric" />
          <FormField control={form.control} name="infants" label="Infants" inputMode="numeric" />
        </div>
        <p className="text-xs text-muted-foreground">Everyone aboard takes a seat, infants too.</p>
        {offersPrivate && (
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
                Private trip: the group takes every seat, at{' '}
                {formatMoney(selected?.service.privatePrice ?? 0, currency)}
              </label>
            )}
          />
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
      <FormTextarea control={form.control} name="notes" label="Notes" hint="Optional." rows={3} />

      <FieldSet>
        <Controller
          control={form.control}
          name="override"
          render={({ field }) => (
            <label className="flex items-center gap-2 text-sm font-medium">
              <input
                type="checkbox"
                checked={field.value}
                onChange={(e) => field.onChange(e.target.checked)}
                onBlur={field.onBlur}
                className="accent-primary"
              />
              Charge a different price
            </label>
          )}
        />
        {values.override && (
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

      <section aria-labelledby="total-heading" className="grid gap-2 rounded-lg border p-4">
        <h3 id="total-heading" className="text-sm font-semibold">
          Total
        </h3>
        {!selected ? (
          <p className="text-sm text-muted-foreground">Pick a departure to see the price.</p>
        ) : quote && !quote.ok ? (
          <p className="text-sm text-destructive-text">{quote.message}</p>
        ) : quote?.ok ? (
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
                <span className="tabular-nums">
                  {formatMoney(quote.price.priceAmount, currency)}
                </span>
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
        ) : null}
        {seatsWarning && <p className="text-sm text-warning-text">{seatsWarning}</p>}
      </section>

      {error && <Notice tone="error">{error}</Notice>}
      <div className="flex justify-end">
        <Button type="submit" disabled={pending}>
          {pending ? 'Please wait…' : 'Save booking'}
        </Button>
      </div>
    </form>
  );
}
