'use client';

import {
  EMPTY_RENTAL_FORM,
  RENTAL_GUESTS_PER_ITEM_MAX,
  RENTAL_ITEMS_MAX,
  RENTAL_TEXT_MAX_LENGTH,
  rentalFormSchema,
  rentalToFormValues,
  serviceResponseSchema,
  type OrganizationPlan,
  type RentalFormOutput,
  type RentalFormValues,
  type Service,
} from '@agova/validation';
import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent, type ReactNode } from 'react';
import { Controller, useForm, useWatch, type Control } from 'react-hook-form';
import { FormField } from '@/components/form-field';
import { FormTextarea } from '@/components/form-textarea';
import { Notice } from '@/components/notice';
import { TextLink } from '@/components/text-link';
import { Button } from '@/components/ui/button';
import { FieldError, FieldLegend, FieldSet } from '@/components/ui/field';
import { API_GENERIC_ERROR, apiErrorMessage, apiRequest } from '@/lib/api-client';
import { notify } from '@/lib/notify';
import { cn } from '@/lib/utils';
import { SERVICE_PAGE_GRID } from './service-page-grid';

type FormControl = Control<RentalFormValues, unknown, RentalFormOutput>;

const RENTED_BY_OPTIONS = [
  { value: 'HOUR', label: 'The hour', hint: 'Within one day’s opening hours.' },
  {
    value: 'DAY',
    label: 'The day',
    hint: 'Back at the pick-up time on the last day. Can run several days.',
  },
  { value: 'BOTH', label: 'Both', hint: 'Staff choose hours or days when booking.' },
] as const;

/** "Rented by": the hour, the day or both, as radio cards (NewRental and RentalService boards). */
function RentedByField({ control }: { control: FormControl }) {
  return (
    <Controller
      control={control}
      name="rentedBy"
      render={({ field, fieldState }) => (
        <FieldSet data-invalid={fieldState.invalid}>
          <FieldLegend variant="label">Rented by</FieldLegend>
          <div className="grid gap-2 sm:grid-cols-3">
            {RENTED_BY_OPTIONS.map((option) => (
              <label
                key={option.value}
                className="flex cursor-pointer items-start gap-3 rounded-lg border bg-card p-3 text-sm has-checked:border-primary has-checked:bg-primary/5 has-checked:ring-1 has-checked:ring-primary has-focus-visible:ring-[3px] has-focus-visible:ring-ring/50"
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

/** A titled block of the page layout; in the drawer, a heading over its fields. */
function Section({
  layout,
  id,
  title,
  description,
  children,
}: {
  layout: 'stack' | 'page';
  id: string;
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      className={
        layout === 'page'
          ? 'grid min-w-0 gap-5 rounded-xl border bg-card p-4 text-card-foreground sm:p-6'
          : 'grid min-w-0 gap-4'
      }
    >
      <div className="grid gap-1">
        <h2
          id={id}
          className={layout === 'page' ? 'text-base font-semibold' : 'text-sm font-semibold'}
        >
          {title}
        </h2>
        {description && <p className="text-sm text-muted-foreground">{description}</p>}
      </div>
      {children}
    </section>
  );
}

interface RentalFormProps {
  organizationId: string;
  currency: string;
  /** The rental being edited; omitted when creating one. */
  service?: Service;
  /** "stack": the New rental drawer. "page": the rental's page, in two columns (RentalService). */
  layout?: 'stack' | 'page';
  /** Off the Website plan the description is not shown or sent (ADR-0017); what is saved stays. */
  plan: OrganizationPlan;
  /** Items out of use now (ADR-0021 decision 16): they count in "How many you have". */
  outOfUse?: number;
  /** In the drawer, the button beside Create rental that closes it. */
  cancel?: ReactNode;
}

/**
 * Creates or edits a rental (ADR-0021 decision 5): numbered items rented by the hour, the day or
 * both, picked up and brought back within opening hours. Amounts are typed in the organization's
 * currency and sent as centavos, times as minutes; the API checks everything again, and refuses
 * fewer items than are booked for rentals still to come (decision 10).
 */
export function RentalForm({
  organizationId,
  currency,
  service,
  layout = 'stack',
  plan,
  outOfUse = 0,
  cancel,
}: RentalFormProps) {
  const full = plan === 'WEBSITE';
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const form = useForm<RentalFormValues, unknown, RentalFormOutput>({
    resolver: zodResolver(rentalFormSchema),
    defaultValues: service ? rentalToFormValues(service) : EMPTY_RENTAL_FORM,
  });
  const pending = form.formState.isSubmitting;
  const rentedBy = useWatch({ control: form.control, name: 'rentedBy' });
  const byHour = rentedBy !== 'DAY';
  const byDay = rentedBy !== 'HOUR';
  const base = `/api/v1/organizations/${organizationId}/services` as const;

  async function onSubmit(values: RentalFormOutput) {
    setError(null);
    // Off the Website plan the saved description is left as it is.
    const { description, ...rest } = values;
    const body = full ? { ...rest, description } : service ? rest : { ...rest, description: '' };
    try {
      const res = service
        ? await apiRequest(`${base}/${service.id}/rental`, 'PATCH', body)
        : await apiRequest(`${base}/rentals`, 'POST', body);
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
        form.reset(rentalToFormValues(result));
        notify.success('Changes saved.');
        router.refresh();
      } else {
        notify.success('Rental created.');
        router.push(`/o/${organizationId}/services/${result.id}`);
      }
    } catch {
      notify.networkError();
    }
  }

  const details = (
    <Section
      layout={layout}
      id="rental-details"
      title="Details"
      description={
        service
          ? 'Changes apply to new bookings. Existing bookings keep what they were sold.'
          : undefined
      }
    >
      {service && (
        <p className="text-sm">
          <span className="font-medium">Rental</span>
          <span className="text-muted-foreground"> · Chosen when the rental was made.</span>
        </p>
      )}
      <FormField control={form.control} name="name" label="Name" maxLength={200} required />
      {full ? (
        <FormTextarea
          control={form.control}
          name="description"
          label="Description"
          rows={3}
          maxLength={5000}
          hint="What it is and what comes with it: helmets, fuel, a map."
        />
      ) : (
        <p className="text-sm text-muted-foreground" data-testid="service-website-plan-note">
          Descriptions come with the Website plan.{' '}
          <TextLink href={`/o/${organizationId}/public-page#website-plan-heading`}>
            Request a website
          </TextLink>
        </p>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          control={form.control}
          name="itemCount"
          label="How many you have"
          inputMode="numeric"
          maxLength={3}
          required
          hint={
            outOfUse > 0
              ? `Count the ones out of use too: ${outOfUse} ${outOfUse === 1 ? 'is' : 'are'} out now.`
              : `Guests can’t book more than this at once. Up to ${RENTAL_ITEMS_MAX}.`
          }
        />
        <FormField
          control={form.control}
          name="guestsPerUnit"
          label="Each takes"
          inputMode="numeric"
          maxLength={2}
          required
          hint={`Guests per item, such as riders on a scooter. Up to ${RENTAL_GUESTS_PER_ITEM_MAX}.`}
        />
      </div>
      <RentedByField control={form.control} />
    </Section>
  );

  const prices = (
    <Section
      layout={layout}
      id="rental-prices"
      title="Prices"
      description={`In ${currency}, for each item.`}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          control={form.control}
          name="hourlyPrice"
          label="Per hour"
          inputMode="decimal"
          disabled={!byHour}
          required={byHour}
          hint="The hour or Both only."
        />
        <FormField
          control={form.control}
          name="dailyPrice"
          label="Per day"
          inputMode="decimal"
          disabled={!byDay}
          required={byDay}
          hint="The day or Both only."
        />
        {byHour && (
          <FormField
            control={form.control}
            name="minHours"
            label={byDay ? 'Shortest, in hours' : 'Shortest rental, in hours'}
            inputMode="numeric"
            maxLength={2}
            required
          />
        )}
        {byDay && (
          <FormField
            control={form.control}
            name="minDays"
            label={byHour ? 'Shortest, in days' : 'Shortest rental, in days'}
            inputMode="numeric"
            maxLength={1}
            required
          />
        )}
        <FormField
          control={form.control}
          name="depositPercent"
          label="Deposit (%)"
          inputMode="numeric"
          maxLength={4}
          hint="Optional. Paid when the booking is made."
        />
      </div>
    </Section>
  );

  const heldAtPickup = (
    <Section
      layout={layout}
      id="rental-held"
      title="Held at pick-up"
      description="Optional. Shown to guests and on each booking."
    >
      <FormField
        control={form.control}
        name="heldAtPickup"
        label="What you hold"
        maxLength={RENTAL_TEXT_MAX_LENGTH}
        placeholder="Driver’s licence or ₱2,000 cash per item"
        hint="Kumpas records no money for it: you take it and give it back at the counter."
      />
    </Section>
  );

  const pickup = (
    <Section layout={layout} id="rental-pickup" title="Pick-up and return">
      <FormField
        control={form.control}
        name="place"
        label="Where"
        maxLength={RENTAL_TEXT_MAX_LENGTH}
        required
        hint="Where guests collect and bring back the item."
      />
      {/* On the page's narrower column, one under the other until both times fit in full. */}
      <div
        className={cn('grid gap-4 sm:grid-cols-2', layout === 'page' && 'lg:max-xl:grid-cols-1')}
      >
        <FormField
          control={form.control}
          name="opensAt"
          label="Opens"
          type="time"
          step={1800}
          required
        />
        <FormField
          control={form.control}
          name="closesAt"
          label="Closes"
          type="time"
          step={1800}
          required
        />
      </div>
      <p className="text-xs text-muted-foreground">
        Pick-ups every 30 minutes while open. An item can go out again the moment it is due back.
        {!service && ' Close dates on its page.'}
      </p>
    </Section>
  );

  const formProps = {
    noValidate: true,
    onSubmit: (event: FormEvent<HTMLFormElement>) => void form.handleSubmit(onSubmit)(event),
    'aria-label': service ? 'Rental settings' : 'New rental',
  } as const;

  if (layout === 'page') {
    return (
      <form {...formProps} className={SERVICE_PAGE_GRID}>
        <div className="grid min-w-0 gap-6">{details}</div>
        <div className="grid min-w-0 gap-6">
          {prices}
          {heldAtPickup}
          {pickup}
        </div>
        <div className="grid gap-3 rounded-xl border bg-card px-4 py-3 lg:col-span-2">
          {error && <Notice tone="error">{error}</Notice>}
          <div className="flex flex-wrap items-center justify-end gap-3">
            <p className="mr-auto text-sm text-muted-foreground">
              Details, prices and pick-up save here.
            </p>
            <Button type="submit" disabled={pending}>
              {pending ? 'Please wait…' : 'Save changes'}
            </Button>
          </div>
        </div>
      </form>
    );
  }
  return (
    <form {...formProps} className="grid gap-8">
      {details}
      {prices}
      {pickup}
      {error && <Notice tone="error">{error}</Notice>}
      <div className="flex justify-end gap-2">
        {cancel}
        <Button type="submit" disabled={pending}>
          {pending ? 'Please wait…' : 'Create rental'}
        </Button>
      </div>
    </form>
  );
}
