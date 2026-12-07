'use client';

import {
  EMPTY_SERVICE_FORM,
  serviceFormSchema,
  serviceResponseSchema,
  serviceToFormValues,
  type Service,
  type ServiceFormOutput,
  type ServiceFormValues,
} from '@agova/validation';
import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { FormField } from '@/components/form-field';
import { FormTextarea } from '@/components/form-textarea';
import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import { FieldError, FieldLegend, FieldSet } from '@/components/ui/field';
import {
  API_GENERIC_ERROR,
  API_NETWORK_ERROR,
  apiErrorMessage,
  apiRequest,
} from '@/lib/api-client';

interface ServiceFormProps {
  organizationId: string;
  currency: string;
  /** The service being edited; omitted when creating one. */
  service?: Service;
}

const CONFIRMATION_OPTIONS = [
  {
    value: 'INSTANT',
    label: 'Instant',
    hint: 'Guest bookings are confirmed at once, or as soon as they are paid.',
  },
  {
    value: 'ON_REQUEST',
    label: 'On request',
    hint: 'You approve each guest booking within 24 hours.',
  },
] as const;

/**
 * Creates or edits a service (ADR-0004). Amounts are typed in the organization's currency and sent
 * as centavos; the API checks everything again.
 */
export function ServiceForm({ organizationId, currency, service }: ServiceFormProps) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const form = useForm<ServiceFormValues, unknown, ServiceFormOutput>({
    resolver: zodResolver(serviceFormSchema),
    defaultValues: service ? serviceToFormValues(service) : EMPTY_SERVICE_FORM,
  });
  const pending = form.formState.isSubmitting;
  const base = `/api/v1/organizations/${organizationId}/services` as const;

  async function onSubmit(values: ServiceFormOutput) {
    setError(null);
    setSaved(false);
    try {
      const res = service
        ? await apiRequest(`${base}/${service.id}`, 'PATCH', values)
        : await apiRequest(base, 'POST', values);
      if (!res.ok) {
        setError(await apiErrorMessage(res));
        return;
      }
      const parsed = serviceResponseSchema.safeParse(await res.json());
      if (!parsed.success) {
        setError(API_GENERIC_ERROR);
        return;
      }
      const result = parsed.data.service;
      if (service) {
        form.reset(serviceToFormValues(result));
        setSaved(true);
        router.refresh();
      } else {
        router.push(`/o/${organizationId}/services/${result.id}`);
      }
    } catch {
      setError(API_NETWORK_ERROR);
    }
  }

  const priceHint = (extra: string) => `In ${currency}. ${extra}`;

  return (
    <form
      method="post"
      noValidate
      onSubmit={(e) => void form.handleSubmit(onSubmit)(e)}
      aria-busy={pending}
      className="grid gap-5"
    >
      <FormField control={form.control} name="name" label="Name" maxLength={200} required />
      <FormTextarea
        control={form.control}
        name="description"
        label="Description"
        rows={4}
        maxLength={5000}
        hint="What guests do, where they go, and what is included."
      />
      <div className="grid gap-4 sm:grid-cols-3">
        <FormField
          control={form.control}
          name="durationHours"
          label="Hours"
          inputMode="numeric"
          required
        />
        <FormField
          control={form.control}
          name="durationMinutes"
          label="Minutes"
          inputMode="numeric"
        />
        <FormField
          control={form.control}
          name="defaultCapacity"
          label="Seats per departure"
          inputMode="numeric"
          required
          hint="Everyone aboard counts, infants too."
        />
      </div>
      <FieldSet>
        <FieldLegend variant="label">Prices per person</FieldLegend>
        <div className="grid gap-4 sm:grid-cols-3">
          <FormField
            control={form.control}
            name="adultPrice"
            label="Adult"
            inputMode="decimal"
            required
            hint={priceHint('Required.')}
          />
          <FormField
            control={form.control}
            name="childPrice"
            label="Child"
            inputMode="decimal"
            hint={priceHint('Empty: no children.')}
          />
          <FormField
            control={form.control}
            name="infantPrice"
            label="Infant"
            inputMode="decimal"
            hint={priceHint('Empty: no infants. 0: free.')}
          />
        </div>
      </FieldSet>
      <FormField
        control={form.control}
        name="privatePrice"
        label="Private trip price"
        inputMode="decimal"
        hint={priceHint(
          'For one group that takes every seat of a departure. Empty: no private option.',
        )}
      />
      <FormField
        control={form.control}
        name="depositPercent"
        label="Deposit (%)"
        inputMode="numeric"
        hint="The share of the price guests pay online when they book, from 1 to 100; fees paid on the day are not included. Empty: everything is paid on the day. Guests pay it through your PayMongo account, which the owner connects; until then, guests are asked to contact you."
      />
      <Controller
        control={form.control}
        name="confirmationMode"
        render={({ field, fieldState }) => (
          <FieldSet data-invalid={fieldState.invalid}>
            <FieldLegend variant="label">Guest bookings</FieldLegend>
            <div className="grid gap-2 sm:grid-cols-2">
              {CONFIRMATION_OPTIONS.map((option) => (
                <label
                  key={option.value}
                  className="flex cursor-pointer items-start gap-3 rounded-md border p-3 text-sm has-checked:border-primary has-checked:bg-accent/40 has-focus-visible:ring-[3px] has-focus-visible:ring-ring/50"
                >
                  <input
                    type="radio"
                    name={field.name}
                    value={option.value}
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
            <FieldError errors={[fieldState.error]} />
          </FieldSet>
        )}
      />
      {error && <Notice tone="error">{error}</Notice>}
      {saved && !form.formState.isDirty && <Notice tone="success">Changes saved.</Notice>}
      <div className="flex justify-end gap-2">
        <Button type="submit" disabled={pending}>
          {pending ? 'Please wait…' : service ? 'Save changes' : 'Create service'}
        </Button>
      </div>
    </form>
  );
}
