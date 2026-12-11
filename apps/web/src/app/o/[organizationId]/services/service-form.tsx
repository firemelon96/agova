'use client';

import {
  DEPARTURE_PERIODS_MAX,
  EMPTY_SERVICE_FORM,
  INCLUSIONS_MAX,
  PACKAGE_DAYS_MAX,
  serviceFormSchema,
  serviceResponseSchema,
  serviceToFormValues,
  type InclusionCategory,
  type Service,
  type ServiceFormOutput,
  type ServiceFormValues,
} from '@agova/validation';
import { zodResolver } from '@hookform/resolvers/zod';
import { Plus, Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import {
  Controller,
  useFieldArray,
  useForm,
  useWatch,
  type Control,
  type FieldPath,
} from 'react-hook-form';
import { FormField } from '@/components/form-field';
import { FormSelect } from '@/components/form-select';
import { FormTextarea } from '@/components/form-textarea';
import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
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

const TOUR_TYPE_OPTIONS = [
  { value: 'DAY', label: 'Day tour', hint: 'Within a day, such as island hopping or a city tour.' },
  {
    value: 'PACKAGE',
    label: 'Package tour',
    hint: 'Over several days, with an itinerary and what is included.',
  },
] as const;

const BOOKING_MODE_OPTIONS = [
  { value: 'JOINERS', label: 'Joiners', hint: 'Guests share a departure’s seats.' },
  { value: 'PRIVATE', label: 'Private groups', hint: 'One group takes every seat.' },
  { value: 'BOTH', label: 'Both', hint: 'Guests choose joining or private.' },
] as const;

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

const INCLUSION_OPTIONS: { value: InclusionCategory; label: string }[] = [
  { value: 'ACCOMMODATION', label: 'Accommodation' },
  { value: 'TRANSFER', label: 'Transfer' },
  { value: 'MEAL', label: 'Meal' },
  { value: 'ACTIVITY', label: 'Activity' },
  { value: 'OTHER', label: 'Other' },
];

type FormControl = Control<ServiceFormValues, unknown, ServiceFormOutput>;

/** A set of radio cards bound to one form field. */
function ChoiceField({
  control,
  name,
  legend,
  options,
  columns = 2,
}: {
  control: FormControl;
  name: FieldPath<ServiceFormValues>;
  legend: string;
  options: readonly { value: string; label: string; hint: string }[];
  columns?: 2 | 3;
}) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => (
        <FieldSet data-invalid={fieldState.invalid}>
          <FieldLegend variant="label">{legend}</FieldLegend>
          <div
            className={columns === 3 ? 'grid gap-2 sm:grid-cols-3' : 'grid gap-2 sm:grid-cols-2'}
          >
            {options.map((option) => (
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
  );
}

const WEEKDAYS = [
  { value: 1, short: 'Mon', name: 'Monday' },
  { value: 2, short: 'Tue', name: 'Tuesday' },
  { value: 3, short: 'Wed', name: 'Wednesday' },
  { value: 4, short: 'Thu', name: 'Thursday' },
  { value: 5, short: 'Fri', name: 'Friday' },
  { value: 6, short: 'Sat', name: 'Saturday' },
  { value: 7, short: 'Sun', name: 'Sunday' },
] as const;

/** The days of the week the tour runs (ADR-0015): open for booking on each, unless closed. */
function WeekdaysField({ control }: { control: FormControl }) {
  return (
    <Controller
      control={control}
      name="operatingWeekdays"
      render={({ field, fieldState }) => {
        const days: number[] = field.value;
        const toggle = (day: number, on: boolean) =>
          field.onChange(on ? [...days, day].sort((a, b) => a - b) : days.filter((d) => d !== day));
        return (
          <FieldSet data-invalid={fieldState.invalid}>
            <FieldLegend variant="label">Runs on</FieldLegend>
            <p className="text-xs text-muted-foreground">
              Guests can book every day ticked, unless you close the date.
            </p>
            <div className="flex flex-wrap gap-2">
              {WEEKDAYS.map((day) => (
                <label
                  key={day.value}
                  className="flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm has-data-[state=checked]:border-primary has-data-[state=checked]:bg-accent/40"
                >
                  <Checkbox
                    checked={days.includes(day.value)}
                    onCheckedChange={(checked) => toggle(day.value, checked === true)}
                    onBlur={field.onBlur}
                    aria-label={day.name}
                    aria-invalid={fieldState.invalid || undefined}
                  />
                  <span aria-hidden="true">{day.short}</span>
                </label>
              ))}
            </div>
            <FieldError errors={[fieldState.error]} />
          </FieldSet>
        );
      }}
    />
  );
}

/** A titled group of rows, with its own error (a rule across the rows) and an add button. */
function RowsSection({
  legend,
  hint,
  error,
  children,
  addLabel,
  canAdd,
  onAdd,
}: {
  legend: string;
  hint: string;
  error: string | undefined;
  children: ReactNode;
  addLabel: string;
  canAdd: boolean;
  onAdd: () => void;
}) {
  return (
    <FieldSet data-invalid={error !== undefined}>
      <FieldLegend variant="label">{legend}</FieldLegend>
      <p className="text-xs text-muted-foreground">{hint}</p>
      {children}
      {error && (
        <p role="alert" className="text-sm text-destructive-text">
          {error}
        </p>
      )}
      <div>
        <Button type="button" variant="outline" size="sm" disabled={!canAdd} onClick={onAdd}>
          <Plus aria-hidden /> {addLabel}
        </Button>
      </div>
    </FieldSet>
  );
}

function RemoveButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="sm:mt-6"
      onClick={onClick}
      aria-label={label}
    >
      <Trash2 aria-hidden />
    </Button>
  );
}

/**
 * Creates or edits a tour (ADR-0004, ADR-0014): day or package, for joiners, private groups or
 * both, with departure periods, and for a package its itinerary and what it includes. Amounts are
 * typed in the organization's currency and sent as centavos; the API checks everything again.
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
  const tourType = useWatch({ control: form.control, name: 'tourType' });
  const bookingModes = useWatch({ control: form.control, name: 'bookingModes' });
  const periods = useFieldArray({ control: form.control, name: 'departurePeriods' });
  const itinerary = useFieldArray({ control: form.control, name: 'itinerary' });
  const inclusions = useFieldArray({ control: form.control, name: 'inclusions' });
  const errors = form.formState.errors;
  const isPackage = tourType === 'PACKAGE';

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
        hint="What guests do and where they go."
      />
      <ChoiceField
        control={form.control}
        name="tourType"
        legend="Tour type"
        options={TOUR_TYPE_OPTIONS}
      />
      <div className="grid gap-4 sm:grid-cols-3">
        {isPackage ? (
          <>
            <FormField
              control={form.control}
              name="durationDays"
              label="Days"
              inputMode="numeric"
              required
              hint={`2 to ${PACKAGE_DAYS_MAX}.`}
            />
            <FormField
              control={form.control}
              name="durationNights"
              label="Nights"
              inputMode="numeric"
              required
              hint="As many as the days, or one fewer."
            />
          </>
        ) : (
          <>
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
          </>
        )}
        <FormField
          control={form.control}
          name="defaultCapacity"
          label="Seats per departure"
          inputMode="numeric"
          required
          hint="Everyone aboard counts, infants too."
        />
      </div>
      <ChoiceField
        control={form.control}
        name="bookingModes"
        legend="Who can book"
        options={BOOKING_MODE_OPTIONS}
        columns={3}
      />
      {bookingModes !== 'PRIVATE' && (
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
      )}
      {bookingModes !== 'JOINERS' && (
        <FormField
          control={form.control}
          name="privatePrice"
          label="Private trip price"
          inputMode="decimal"
          required
          hint={priceHint(
            bookingModes === 'PRIVATE'
              ? 'For one group that takes every seat of a departure. Groups of every age.'
              : 'For one group that takes every seat of a departure.',
          )}
        />
      )}
      {isPackage && bookingModes !== 'JOINERS' && (
        <p className="text-xs text-muted-foreground">
          A private package also closes this tour&apos;s other departures during its days.
        </p>
      )}
      <FormField
        control={form.control}
        name="depositPercent"
        label="Deposit (%)"
        inputMode="numeric"
        hint="The share of the price guests pay online when they book, from 1 to 100; fees paid on the day are not included. Empty: everything is paid on the day. Guests pay it through your PayMongo account, which the owner connects; until then, guests are asked to contact you. Guests book private trips online only with a deposit."
      />
      <ChoiceField
        control={form.control}
        name="confirmationMode"
        legend="Guest bookings"
        options={CONFIRMATION_OPTIONS}
      />

      <RowsSection
        legend="Departure periods"
        hint="Name the times this tour leaves, such as Morning at 08:00. Guests book each one on every day the tour runs. A tour without a departure period cannot be booked."
        error={errors.departurePeriods?.message ?? errors.departurePeriods?.root?.message}
        addLabel="Add period"
        canAdd={periods.fields.length < DEPARTURE_PERIODS_MAX}
        onAdd={() => periods.append({ name: '', startTime: '' })}
      >
        {periods.fields.length > 0 && (
          <ul className="grid gap-3">
            {periods.fields.map((item, index) => (
              <li key={item.id} className="grid gap-3 sm:grid-cols-[1fr_9rem_auto] sm:items-start">
                <FormField
                  control={form.control}
                  name={`departurePeriods.${index}.name`}
                  label="Period"
                  maxLength={40}
                  placeholder="Morning"
                  required
                />
                <FormField
                  control={form.control}
                  name={`departurePeriods.${index}.startTime`}
                  label="Starts at"
                  type="time"
                  required
                />
                <RemoveButton
                  label={`Remove period ${index + 1}`}
                  onClick={() => periods.remove(index)}
                />
              </li>
            ))}
          </ul>
        )}
      </RowsSection>

      <WeekdaysField control={form.control} />

      {isPackage && (
        <>
          <RowsSection
            legend="Itinerary"
            hint="Optional. One entry per day, in order, shown to guests."
            error={errors.itinerary?.message ?? errors.itinerary?.root?.message}
            addLabel="Add day"
            canAdd={itinerary.fields.length < PACKAGE_DAYS_MAX}
            onAdd={() =>
              itinerary.append({ title: '', description: '', activities: '', destinations: '' })
            }
          >
            {itinerary.fields.length > 0 && (
              <ol className="grid gap-4">
                {itinerary.fields.map((item, index) => (
                  <li key={item.id} className="grid gap-3 rounded-md border p-3">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm font-medium">Day {index + 1}</p>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        onClick={() => itinerary.remove(index)}
                        aria-label={`Remove day ${index + 1}`}
                      >
                        <Trash2 aria-hidden />
                      </Button>
                    </div>
                    <FormField
                      control={form.control}
                      name={`itinerary.${index}.title`}
                      label="Title"
                      maxLength={120}
                      required
                    />
                    <FormTextarea
                      control={form.control}
                      name={`itinerary.${index}.description`}
                      label="Description"
                      rows={2}
                      maxLength={2000}
                    />
                    <div className="grid gap-3 sm:grid-cols-2">
                      <FormTextarea
                        control={form.control}
                        name={`itinerary.${index}.destinations`}
                        label="Places"
                        rows={3}
                        hint="One per line."
                      />
                      <FormTextarea
                        control={form.control}
                        name={`itinerary.${index}.activities`}
                        label="Activities"
                        rows={3}
                        hint="One per line."
                      />
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </RowsSection>

          <RowsSection
            legend="What is included"
            hint="Optional. Shown to guests; nothing here is booked separately."
            error={errors.inclusions?.message ?? errors.inclusions?.root?.message}
            addLabel="Add item"
            canAdd={inclusions.fields.length < INCLUSIONS_MAX}
            onAdd={() => inclusions.append({ category: 'ACCOMMODATION', description: '' })}
          >
            {inclusions.fields.length > 0 && (
              <ul className="grid gap-3">
                {inclusions.fields.map((item, index) => (
                  <li
                    key={item.id}
                    className="grid gap-3 sm:grid-cols-[11rem_1fr_auto] sm:items-start"
                  >
                    <FormSelect
                      control={form.control}
                      name={`inclusions.${index}.category`}
                      label="Kind"
                      options={INCLUSION_OPTIONS}
                    />
                    <FormField
                      control={form.control}
                      name={`inclusions.${index}.description`}
                      label="Description"
                      maxLength={200}
                      placeholder="2 nights, beachfront room"
                      required
                    />
                    <RemoveButton
                      label={`Remove item ${index + 1}`}
                      onClick={() => inclusions.remove(index)}
                    />
                  </li>
                ))}
              </ul>
            )}
          </RowsSection>
        </>
      )}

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
