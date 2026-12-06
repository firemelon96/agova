'use client';

import {
  feesToFormValues,
  SERVICE_FEES_MAX,
  serviceFeesFormSchema,
  serviceResponseSchema,
  type Service,
  type ServiceFeesFormOutput,
  type ServiceFeesFormValues,
} from '@agova/validation';
import { zodResolver } from '@hookform/resolvers/zod';
import { Plus, Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Controller, useFieldArray, useForm } from 'react-hook-form';
import { FormField } from '@/components/form-field';
import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import { Field, FieldError, FieldLabel } from '@/components/ui/field';
import {
  API_GENERIC_ERROR,
  API_NETWORK_ERROR,
  apiErrorMessage,
  apiRequest,
} from '@/lib/api-client';
import { feeCollectionLabel } from '@/lib/services';

interface ServiceFeesFormProps {
  organizationId: string;
  currency: string;
  service: Service;
}

const COLLECTIONS = ['PAY_ON_DAY', 'INCLUDED'] as const;

/**
 * Per-person fees such as an environmental fee (ADR-0004). They apply to adults and children,
 * not infants. Saving replaces the whole list.
 */
export function ServiceFeesForm({ organizationId, currency, service }: ServiceFeesFormProps) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const form = useForm<ServiceFeesFormValues, unknown, ServiceFeesFormOutput>({
    resolver: zodResolver(serviceFeesFormSchema),
    defaultValues: feesToFormValues(service),
  });
  const { fields, append, remove } = useFieldArray({ control: form.control, name: 'fees' });
  const pending = form.formState.isSubmitting;

  async function onSubmit(values: ServiceFeesFormOutput) {
    setError(null);
    setSaved(false);
    try {
      const res = await apiRequest(
        `/api/v1/organizations/${organizationId}/services/${service.id}/fees`,
        'PUT',
        values,
      );
      if (!res.ok) {
        setError(await apiErrorMessage(res));
        return;
      }
      const parsed = serviceResponseSchema.safeParse(await res.json());
      if (!parsed.success) {
        setError(API_GENERIC_ERROR);
        return;
      }
      form.reset(feesToFormValues(parsed.data.service));
      setSaved(true);
      router.refresh();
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
      className="grid gap-4"
    >
      {fields.length === 0 ? (
        <p className="text-sm text-muted-foreground">No fees. Add one if guests pay extra.</p>
      ) : (
        <ul className="grid gap-4">
          {fields.map((item, index) => (
            <li
              key={item.id}
              className="grid gap-3 rounded-md border p-3 sm:grid-cols-[1fr_9rem_12rem_auto] sm:items-start"
            >
              <FormField
                control={form.control}
                name={`fees.${index}.name`}
                label="Fee"
                maxLength={100}
                required
              />
              <FormField
                control={form.control}
                name={`fees.${index}.amount`}
                label={`Per person (${currency})`}
                inputMode="decimal"
                required
              />
              <Controller
                control={form.control}
                name={`fees.${index}.collection`}
                render={({ field, fieldState }) => (
                  <Field data-invalid={fieldState.invalid} className="gap-2">
                    <FieldLabel htmlFor={field.name}>Collected</FieldLabel>
                    <select
                      {...field}
                      id={field.name}
                      className="h-9 w-full rounded-md border border-input bg-transparent px-2 text-base shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 md:text-sm dark:bg-input/30"
                    >
                      {COLLECTIONS.map((value) => (
                        <option key={value} value={value}>
                          {feeCollectionLabel(value)}
                        </option>
                      ))}
                    </select>
                    <FieldError errors={[fieldState.error]} />
                  </Field>
                )}
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="sm:mt-6"
                onClick={() => remove(index)}
                aria-label={`Remove fee ${index + 1}`}
              >
                <Trash2 aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-muted-foreground">
        Fees apply to adults and children, not infants. &ldquo;Paid on the day&rdquo; fees are shown
        to guests on top of the price.
      </p>
      {error && <Notice tone="error">{error}</Notice>}
      {saved && !form.formState.isDirty && <Notice tone="success">Fees saved.</Notice>}
      <div className="flex flex-wrap justify-between gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={fields.length >= SERVICE_FEES_MAX}
          onClick={() => append({ name: '', amount: '', collection: 'PAY_ON_DAY' })}
        >
          <Plus aria-hidden /> Add fee
        </Button>
        <Button type="submit" disabled={pending || !form.formState.isDirty}>
          {pending ? 'Please wait…' : 'Save fees'}
        </Button>
      </div>
    </form>
  );
}
