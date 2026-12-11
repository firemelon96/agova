'use client';

import {
  createDeparturesResponseSchema,
  DEPARTURE_TIMES_MAX,
  departureScheduleFormSchema,
  WEEKDAY_LABELS,
  type CreateDeparturesResponse,
  type DeparturePeriod,
  type DepartureScheduleFormOutput,
  type DepartureScheduleFormValues,
} from '@agova/validation';
import { zodResolver } from '@hookform/resolvers/zod';
import { Plus, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { Controller, useFieldArray, useForm } from 'react-hook-form';
import { FormField } from '@/components/form-field';
import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import { FieldError, FieldLegend, FieldSet } from '@/components/ui/field';
import {
  API_GENERIC_ERROR,
  API_NETWORK_ERROR,
  apiErrorMessage,
  apiRequest,
} from '@/lib/api-client';

interface ScheduleDeparturesFormProps {
  organizationId: string;
  serviceId: string;
  defaultCapacity: number;
  /** The tour's departure periods; empty: it is scheduled by start time (ADR-0014). */
  periods: DeparturePeriod[];
  /** Today in the organization's timezone, YYYY-MM-DD. */
  today: string;
  timezone: string;
}

function summary(result: CreateDeparturesResponse): string {
  const parts = [
    `${result.departures.length} ${result.departures.length === 1 ? 'departure' : 'departures'} added.`,
  ];
  if (result.skippedExisting > 0) parts.push(`${result.skippedExisting} already scheduled.`);
  if (result.skippedPast > 0) parts.push(`${result.skippedPast} in the past, skipped.`);
  return parts.join(' ');
}

/**
 * Schedules departures of a service (ADR-0004): one date, or every chosen weekday between two
 * dates, for each chosen departure period of a tour that has them (ADR-0014), else at each start
 * time, in the organization's timezone.
 */
export function ScheduleDeparturesForm({
  organizationId,
  serviceId,
  defaultCapacity,
  periods,
  today,
  timezone,
}: ScheduleDeparturesFormProps) {
  const usesPeriods = periods.length > 0;
  const schema = useMemo(
    () => departureScheduleFormSchema(serviceId, usesPeriods),
    [serviceId, usesPeriods],
  );
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{
    response: CreateDeparturesResponse;
    /** The departures list for the dates just scheduled. */
    listHref: string;
  } | null>(null);
  const form = useForm<DepartureScheduleFormValues, unknown, DepartureScheduleFormOutput>({
    resolver: zodResolver(schema),
    defaultValues: {
      startDate: today,
      endDate: '',
      weekdays: [1, 2, 3, 4, 5, 6, 7],
      times: usesPeriods ? [] : [{ value: '08:00' }],
      periods: periods.map((p) => p.name),
      capacity: '',
    },
  });
  const times = useFieldArray({ control: form.control, name: 'times' });
  const pending = form.formState.isSubmitting;

  async function onSubmit(values: DepartureScheduleFormOutput) {
    setError(null);
    setResult(null);
    try {
      const res = await apiRequest(
        `/api/v1/organizations/${organizationId}/departures`,
        'POST',
        values,
      );
      if (!res.ok) {
        setError(await apiErrorMessage(res));
        return;
      }
      const parsed = createDeparturesResponseSchema.safeParse(await res.json());
      if (!parsed.success) {
        setError(API_GENERIC_ERROR);
        return;
      }
      const p = new URLSearchParams({ from: values.startDate, serviceId });
      if (values.endDate) p.set('to', values.endDate);
      setResult({ response: parsed.data, listHref: `/o/${organizationId}/departures?${p}` });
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
      className="grid gap-5"
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField control={form.control} name="startDate" label="From" type="date" required />
        <FormField
          control={form.control}
          name="endDate"
          label="Until"
          type="date"
          hint="Empty: only the first date. Up to 92 days."
        />
      </div>
      <Controller
        control={form.control}
        name="weekdays"
        render={({ field, fieldState }) => (
          <FieldSet data-invalid={fieldState.invalid}>
            <FieldLegend variant="label">Days</FieldLegend>
            <div className="flex flex-wrap gap-2">
              {WEEKDAY_LABELS.map((label, index) => {
                const day = index + 1;
                const checked = field.value.includes(day);
                return (
                  <label
                    key={label}
                    className="flex cursor-pointer items-center gap-2 rounded-md border px-3 py-1.5 text-sm has-checked:border-primary has-checked:bg-accent/40 has-focus-visible:ring-[3px] has-focus-visible:ring-ring/50"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        field.onChange(
                          checked ? field.value.filter((d) => d !== day) : [...field.value, day],
                        )
                      }
                      onBlur={field.onBlur}
                      className="accent-primary"
                    />
                    {label}
                  </label>
                );
              })}
            </div>
            <FieldError errors={[fieldState.error]} />
          </FieldSet>
        )}
      />
      {usesPeriods ? (
        <Controller
          control={form.control}
          name="periods"
          render={({ field, fieldState }) => (
            <FieldSet data-invalid={fieldState.invalid}>
              <FieldLegend variant="label">Departure periods ({timezone})</FieldLegend>
              <div className="flex flex-wrap gap-2">
                {periods.map((period) => {
                  const checked = field.value.includes(period.name);
                  return (
                    <label
                      key={period.name}
                      className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md border px-3 py-1.5 text-sm has-checked:border-primary has-checked:bg-accent/40 has-focus-visible:ring-[3px] has-focus-visible:ring-ring/50"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          field.onChange(
                            checked
                              ? field.value.filter((name) => name !== period.name)
                              : [...field.value, period.name],
                          )
                        }
                        onBlur={field.onBlur}
                        className="accent-primary"
                      />
                      {period.name}
                      <span className="text-muted-foreground tabular-nums">{period.startTime}</span>
                    </label>
                  );
                })}
              </div>
              <FieldError errors={[fieldState.error]} />
            </FieldSet>
          )}
        />
      ) : (
        <FieldSet>
          <FieldLegend variant="label">Start times ({timezone})</FieldLegend>
          <ul className="flex flex-wrap gap-3">
            {times.fields.map((item, index) => (
              <li key={item.id} className="flex items-start gap-1">
                <div className="w-36">
                  <FormField
                    control={form.control}
                    name={`times.${index}.value`}
                    label={`Time ${index + 1}`}
                    type="time"
                    required
                  />
                </div>
                {times.fields.length > 1 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="mt-6"
                    onClick={() => times.remove(index)}
                    aria-label={`Remove time ${index + 1}`}
                  >
                    <Trash2 aria-hidden />
                  </Button>
                )}
              </li>
            ))}
          </ul>
          <div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={times.fields.length >= DEPARTURE_TIMES_MAX}
              onClick={() => times.append({ value: '' })}
            >
              <Plus aria-hidden /> Add time
            </Button>
          </div>
          <FieldError errors={[form.formState.errors.times?.root ?? form.formState.errors.times]} />
        </FieldSet>
      )}
      <div className="sm:w-1/2">
        <FormField
          control={form.control}
          name="capacity"
          label="Seats on each"
          inputMode="numeric"
          hint={`Empty: ${defaultCapacity}, the service's seats per departure.`}
        />
      </div>
      {error && <Notice tone="error">{error}</Notice>}
      {result && (
        <Notice tone="success">
          {summary(result.response)}{' '}
          <Link href={result.listHref} className="font-medium underline underline-offset-4">
            See departures
          </Link>
        </Notice>
      )}
      <div className="flex justify-end">
        <Button type="submit" disabled={pending}>
          {pending ? 'Please wait…' : 'Add departures'}
        </Button>
      </div>
    </form>
  );
}
