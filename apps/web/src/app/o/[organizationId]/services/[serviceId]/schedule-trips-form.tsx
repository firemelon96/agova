'use client';

import {
  createDeparturesResponseSchema,
  DEPARTURE_RANGE_MAX_DAYS,
  DEPARTURE_TIMES_MAX,
  departureScheduleFormSchema,
  WEEKDAY_LABELS,
  type CreateDeparturesResponse,
  type DepartureScheduleFormOutput,
  type DepartureScheduleFormValues,
} from '@agova/validation';
import { zodResolver } from '@hookform/resolvers/zod';
import { CalendarIcon, Plus, Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import type { DateRange } from 'react-day-picker';
import { Controller, useFieldArray, useForm, useWatch } from 'react-hook-form';
import { FormField } from '@/components/form-field';
import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import { DialogClose } from '@/components/ui/dialog';
import { FieldError, FieldLegend, FieldSet } from '@/components/ui/field';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { API_GENERIC_ERROR, apiErrorMessage, apiRequest } from '@/lib/api-client';
import { addDays, formatDateRange } from '@/lib/departures';
import { notify } from '@/lib/notify';
import { fromPickerDate, toPickerDate } from '@/lib/public-dates';
import { scheduleCount, scheduleCountLabel } from '@/lib/schedule-trips';

interface ScheduleTripsFormProps {
  organizationId: string;
  serviceId: string;
  /** The vehicle's seats: each trip starts with them (ADR-0020 decision 8). */
  defaultCapacity: number;
  /** Today in the organization's timezone, YYYY-MM-DD. */
  today: string;
  timezone: string;
  /** While the trips are being saved, so the dialog stays open. */
  onSaving: (saving: boolean) => void;
  /** The trips were saved: the dialog closes over the refreshed page. */
  onDone: () => void;
}

function summary(result: CreateDeparturesResponse): string {
  const added = result.departures.length;
  const parts = [`${added} ${added === 1 ? 'trip' : 'trips'} scheduled.`];
  if (result.skippedExisting > 0) parts.push(`${result.skippedExisting} already scheduled.`);
  if (result.skippedPast > 0) parts.push(`${result.skippedPast} in the past, skipped.`);
  return parts.join(' ');
}

/**
 * Schedules a transfer's trips (ADR-0020 decision 3), in ScheduleTripsDialog: every chosen
 * weekday in a date range, at each time the vehicle leaves, in the organization's timezone.
 */
export function ScheduleTripsForm({
  organizationId,
  serviceId,
  defaultCapacity,
  today,
  timezone,
  onSaving,
  onDone,
}: ScheduleTripsFormProps) {
  const router = useRouter();
  const schema = useMemo(() => departureScheduleFormSchema(serviceId), [serviceId]);
  const [error, setError] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [draft, setDraft] = useState<DateRange | undefined>();
  const form = useForm<DepartureScheduleFormValues, unknown, DepartureScheduleFormOutput>({
    resolver: zodResolver(schema),
    defaultValues: {
      startDate: today,
      endDate: addDays(today, 29),
      weekdays: [1, 2, 3, 4, 5, 6, 7],
      times: [{ value: '' }],
      periods: [],
      capacity: String(defaultCapacity),
    },
  });
  const times = useFieldArray({ control: form.control, name: 'times' });
  const pending = form.formState.isSubmitting;
  const [startDate, endDate, weekdays, timeValues] = useWatch({
    control: form.control,
    name: ['startDate', 'endDate', 'weekdays', 'times'],
  });
  const count = scheduleCount({
    from: startDate,
    to: endDate,
    weekdays,
    times: timeValues.map((t) => t.value),
  });

  async function onSubmit(values: DepartureScheduleFormOutput) {
    setError(null);
    onSaving(true);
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
      notify.success(summary(parsed.data));
      onDone();
      router.refresh();
    } catch {
      notify.networkError();
    } finally {
      onSaving(false);
    }
  }

  /** The first click starts a range, the second ends it (either way round). */
  function pick(day: Date) {
    const clicked = fromPickerDate(day);
    const start = draft?.from && !draft.to ? fromPickerDate(draft.from) : null;
    if (start === null) {
      setDraft({ from: day, to: undefined });
      return;
    }
    const [first, last] = clicked < start ? [clicked, start] : [start, clicked];
    form.setValue('startDate', first, { shouldValidate: true });
    form.setValue('endDate', last, { shouldValidate: true });
    setDraft(undefined);
    setPickerOpen(false);
  }
  const rangeStart = draft?.from && !draft.to ? fromPickerDate(draft.from) : null;
  const disabled = [
    { before: toPickerDate(today) },
    ...(rangeStart === null
      ? []
      : [{ after: toPickerDate(addDays(rangeStart, DEPARTURE_RANGE_MAX_DAYS - 1)) }]),
  ];
  const lastDate = endDate === '' ? startDate : endDate;
  const dateError = form.formState.errors.startDate ?? form.formState.errors.endDate;

  return (
    <form
      method="post"
      noValidate
      onSubmit={(e) => void form.handleSubmit(onSubmit)(e)}
      aria-busy={pending}
      className="grid gap-6"
    >
      <FieldSet data-invalid={dateError !== undefined}>
        <FieldLegend variant="label">Dates</FieldLegend>
        {/* Modal, so a calendar taller than the screen scrolls inside the dialog. */}
        <Popover
          modal
          open={pickerOpen}
          onOpenChange={(next) => {
            setPickerOpen(next);
            if (!next) setDraft(undefined);
          }}
        >
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="outline"
              className="w-full justify-start font-normal sm:w-72"
              data-testid="schedule-dates"
            >
              <CalendarIcon aria-hidden="true" />
              {formatDateRange(startDate, lastDate)}
            </Button>
          </PopoverTrigger>
          <PopoverContent
            className="max-h-(--radix-popover-content-available-height) w-auto overflow-y-auto p-0"
            align="start"
          >
            <Calendar
              mode="range"
              numberOfMonths={2}
              selected={draft ?? { from: toPickerDate(startDate), to: toPickerDate(lastDate) }}
              defaultMonth={toPickerDate(startDate)}
              // onSelect, so the calendar marks only the range given, not each day clicked.
              onSelect={(_range, day) => pick(day)}
              disabled={disabled}
            />
            <p className="border-t px-3 py-2 text-xs text-muted-foreground">
              Up to {DEPARTURE_RANGE_MAX_DAYS} days at a time.
            </p>
          </PopoverContent>
        </Popover>
        <FieldError errors={[dateError]} />
      </FieldSet>
      <Controller
        control={form.control}
        name="weekdays"
        render={({ field, fieldState }) => (
          <FieldSet data-invalid={fieldState.invalid}>
            <FieldLegend variant="label">On</FieldLegend>
            <div className="flex flex-wrap gap-2">
              {WEEKDAY_LABELS.map((label, index) => {
                const day = index + 1;
                const checked = field.value.includes(day);
                return (
                  <label
                    key={label}
                    className="flex min-h-10 cursor-pointer items-center gap-2 rounded-md border px-3 py-1.5 text-sm has-checked:border-primary has-checked:bg-primary/5 has-focus-visible:ring-[3px] has-focus-visible:ring-ring/50"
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
      <FieldSet>
        <FieldLegend variant="label">Leaves at ({timezone})</FieldLegend>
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
      <div className="sm:w-48">
        <FormField
          control={form.control}
          name="capacity"
          label="Seats"
          inputMode="numeric"
          hint="The vehicle’s seats."
        />
      </div>
      {count && count.trips > 0 && (
        <p className="text-sm" aria-live="polite" data-testid="schedule-count">
          {scheduleCountLabel(count)}{' '}
          <span className="text-muted-foreground">
            A time that already has a trip on a date is left as it is.
          </span>
        </p>
      )}
      {error && <Notice tone="error">{error}</Notice>}
      <div className="flex flex-wrap justify-end gap-2">
        <DialogClose asChild>
          <Button type="button" variant="outline" disabled={pending}>
            Cancel
          </Button>
        </DialogClose>
        <Button type="submit" disabled={pending}>
          {pending
            ? 'Please wait…'
            : count && count.trips > 0
              ? `Schedule ${count.trips} ${count.trips === 1 ? 'trip' : 'trips'}`
              : 'Schedule trips'}
        </Button>
      </div>
    </form>
  );
}
