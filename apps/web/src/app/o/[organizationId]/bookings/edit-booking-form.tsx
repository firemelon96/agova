'use client';

import {
  bookingResponseSchema,
  editBookingForm,
  editBookingFormSchema,
  type EditBookingFormOutput,
  type EditBookingFormValues,
} from '@agova/validation';
import {
  departureBooking,
  type DepartureBooking as Booking,
  type DepartureBookingDetail as BookingDetail,
} from '@/lib/bookings';
import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { FormField } from '@/components/form-field';
import { FormTextarea } from '@/components/form-textarea';
import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import { FieldLegend, FieldSet } from '@/components/ui/field';
import { notify } from '@/lib/notify';
import { API_GENERIC_ERROR, apiErrorMessage, apiRequest } from '@/lib/api-client';

/**
 * Edits a booking's guest details and notes (owner decision, 2026-12-09), and a transfer's
 * pick-up and drop-off (ADR-0020). Party, departure, price and status are changed elsewhere,
 * since they move seats or money.
 */
export function EditBookingForm({
  organizationId,
  booking,
  onSaved,
  onCancel,
}: {
  organizationId: string;
  booking: Booking;
  onSaved: (booking: BookingDetail) => void;
  onCancel: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const form = useForm<EditBookingFormValues, unknown, EditBookingFormOutput>({
    resolver: zodResolver(editBookingFormSchema),
    defaultValues: editBookingForm(booking),
  });
  const pending = form.formState.isSubmitting;

  async function onSubmit(request: EditBookingFormOutput) {
    setError(null);
    try {
      const res = await apiRequest(
        `/api/v1/organizations/${organizationId}/bookings/${booking.id}`,
        'PATCH',
        request,
      );
      if (!res.ok) {
        setError(await apiErrorMessage(res));
        return;
      }
      const parsed = bookingResponseSchema.safeParse(await res.json());
      if (!parsed.success) {
        setError(API_GENERIC_ERROR);
        return;
      }
      notify.success('Booking updated.');
      onSaved(departureBooking(parsed.data.booking));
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
      className="grid gap-5"
      data-testid="edit-booking-form"
    >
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
      {booking.departure.routeFrom !== null && (
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            control={form.control}
            name="pickupPlace"
            label={`Pick up in ${booking.departure.routeFrom}`}
            maxLength={200}
            autoComplete="off"
            required
            hint="A hotel or an address."
          />
          <FormField
            control={form.control}
            name="dropoffPlace"
            label={`Drop off in ${booking.departure.routeTo ?? ''}`}
            maxLength={200}
            autoComplete="off"
            hint="Optional."
          />
        </div>
      )}
      <FormField
        control={form.control}
        name="sourceNote"
        label="Hotel, agent or note"
        hint="Optional."
      />
      <FormTextarea control={form.control} name="notes" label="Notes" hint="Optional." rows={3} />
      {error && <Notice tone="error">{error}</Notice>}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onCancel} disabled={pending}>
          Back
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? 'Please wait…' : 'Save changes'}
        </Button>
      </div>
    </form>
  );
}
