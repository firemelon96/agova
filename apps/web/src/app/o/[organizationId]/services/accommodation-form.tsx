'use client';

import {
  ACCOMMODATION_PLACE_MAX_LENGTH,
  accommodationFormSchema,
  accommodationToFormValues,
  EMPTY_ACCOMMODATION_FORM,
  GUESTS_PER_ROOM_MAX,
  serviceResponseSchema,
  type AccommodationFormOutput,
  type AccommodationFormValues,
  type OrganizationPlan,
  type Service,
} from '@agova/validation';
import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent, type ReactNode } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { FormField } from '@/components/form-field';
import { FormTextarea } from '@/components/form-textarea';
import { Notice } from '@/components/notice';
import { TextLink } from '@/components/text-link';
import { Button } from '@/components/ui/button';
import { extraAdultExample } from '@/lib/accommodation';
import { API_GENERIC_ERROR, apiErrorMessage, apiRequest } from '@/lib/api-client';
import { notify } from '@/lib/notify';
import { FormSection } from './form-section';
import {
  AmenitiesSection,
  BedroomsSection,
  HouseRulesSection,
  PlaceTypeField,
} from './listing-details-fields';
import { SERVICE_PAGE_GRID } from './service-page-grid';

interface AccommodationFormProps {
  organizationId: string;
  currency: string;
  /** The listing being edited; omitted when creating one. */
  service?: Service;
  /** "stack": the New accommodation drawer. "page": the listing's page, in two columns. */
  layout?: 'stack' | 'page';
  /** Off the Website plan the description is not shown or sent (ADR-0017); what is saved stays. */
  plan: OrganizationPlan;
  /** In the drawer, the button beside Create accommodation that closes it. */
  cancel?: ReactNode;
}

/**
 * Creates or edits accommodation (ADR-0022): a room type, a cottage or an entire house booked by
 * the night. The drawer asks for what booking needs; the page adds the listing details. Amounts
 * are typed in the organization's currency; the API checks everything again, and refuses fewer
 * rooms than are booked for stays still to come. Season prices save on their own (SeasonPrices).
 */
export function AccommodationForm({
  organizationId,
  currency,
  service,
  layout = 'stack',
  plan,
  cancel,
}: AccommodationFormProps) {
  const full = plan === 'WEBSITE';
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const form = useForm<AccommodationFormValues, unknown, AccommodationFormOutput>({
    resolver: zodResolver(accommodationFormSchema),
    defaultValues: service ? accommodationToFormValues(service) : EMPTY_ACCOMMODATION_FORM,
  });
  const { control } = form;
  const pending = form.formState.isSubmitting;
  const [placeType, nightlyPrice, extraAdultFee, adultsIncluded, guestsPerRoom, depositPercent] =
    useWatch({
      control,
      name: [
        'placeType',
        'nightlyPrice',
        'extraAdultFee',
        'adultsIncluded',
        'guestsPerRoom',
        'depositPercent',
      ],
    });
  const noun = { HOUSE: 'house', COTTAGE: 'cottage', ROOM: 'room' }[placeType];
  const page = layout === 'page';
  const example = extraAdultExample(
    { nightlyPrice, extraAdultFee, adultsIncluded, guestsPerRoom },
    currency,
  );
  const base = `/api/v1/organizations/${organizationId}/services` as const;

  async function onSubmit(values: AccommodationFormOutput) {
    setError(null);
    // Off the Website plan the saved description is left as it is.
    const { description, ...rest } = values;
    const body = full ? { ...rest, description } : rest;
    try {
      const res = service
        ? await apiRequest(`${base}/${service.id}/accommodation`, 'PATCH', body)
        : await apiRequest(`${base}/accommodation`, 'POST', body);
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
        form.reset(accommodationToFormValues(result));
        notify.success('Changes saved.');
        router.refresh();
      } else {
        notify.success('Accommodation created.');
        router.push(`/o/${organizationId}/services/${result.id}`);
      }
    } catch {
      notify.networkError();
    }
  }

  const times = (
    <div className="grid gap-4 sm:grid-cols-2">
      <FormField
        control={control}
        name="checkIn"
        label="Check-in from"
        type="time"
        step={1800}
        required
      />
      <FormField
        control={control}
        name="checkOut"
        label="Check-out by"
        type="time"
        step={1800}
        required
      />
    </div>
  );
  const address = (
    <FormField
      control={control}
      name="place"
      label="Address"
      maxLength={ACCOMMODATION_PLACE_MAX_LENGTH}
      required
      hint="Where guests arrive."
    />
  );
  const details = (
    <FormSection
      layout={layout}
      id="stay-details"
      title="Details"
      description={
        service
          ? 'Changes apply to new bookings. Existing bookings keep what they were sold.'
          : undefined
      }
    >
      {page && <PlaceTypeField control={control} />}
      <FormField control={control} name="name" label="Name" maxLength={200} required />
      {full ? (
        <FormTextarea
          control={control}
          name="description"
          label="Description"
          rows={page ? 4 : 3}
          maxLength={5000}
          hint="The room, the beds, the view and what’s included."
        />
      ) : (
        <p className="text-sm text-muted-foreground" data-testid="service-website-plan-note">
          Descriptions come with the Website plan.{' '}
          <TextLink href={`/o/${organizationId}/public-page#website-plan-heading`}>
            Request a website
          </TextLink>
        </p>
      )}
      {service?.accommodation && service.accommodation.houseRooms.length > 0 ? (
        <p className="text-sm text-muted-foreground">
          One house, so one group at a time. Its rooms are counted on their own pages.
        </p>
      ) : (
        <FormField
          control={control}
          name="roomCount"
          label={page ? `How many ${noun}s like this` : 'Rooms like this'}
          inputMode="numeric"
          maxLength={3}
          required
          hint={
            placeType === 'HOUSE'
              ? 'One house takes one group at a time.'
              : 'Counted, not named. You choose which one when the guest arrives.'
          }
        />
      )}
      {!page && (
        <>
          {times}
          {address}
        </>
      )}
    </FormSection>
  );

  const prices = (
    <FormSection
      layout={layout}
      id="stay-prices"
      title={page ? 'Normal price' : `Prices in ${currency}`}
      description={page ? `In ${currency}, for one ${noun}.` : undefined}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          control={control}
          name="nightlyPrice"
          label="Per night"
          inputMode="decimal"
          required
          hint={
            page ? 'Used on nights with no season price.' : 'For the room and the guests included.'
          }
        />
        <FormField
          control={control}
          name="minNights"
          label={page ? 'Shortest stay' : 'Fewest nights'}
          inputMode="numeric"
          maxLength={2}
          required
          hint="In nights."
        />
        <FormField
          control={control}
          name="depositPercent"
          label="Deposit (%)"
          inputMode="numeric"
          maxLength={4}
          hint={
            placeType === 'HOUSE'
              ? 'Paid when the booking is made. Guests can’t book an entire house online without one.'
              : 'Optional. Paid when the booking is made.'
          }
        />
        <FormField
          control={control}
          name="refundDays"
          label="Full refund until"
          inputMode="numeric"
          maxLength={3}
          disabled={depositPercent.trim() === ''}
          required={depositPercent.trim() !== ''}
          hint="Days before check-in. After that you keep the deposit."
        />
      </div>
    </FormSection>
  );

  const guests = (
    <FormSection
      layout={layout}
      id="stay-guests"
      title={page ? 'Guests' : 'Guests in each room'}
      description={page ? `Charge more when a ${noun} takes extra adults.` : undefined}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          control={control}
          name="adultsIncluded"
          label="Adults included"
          inputMode="numeric"
          maxLength={2}
          required
          hint="In the price."
        />
        <FormField
          control={control}
          name="guestsPerRoom"
          label="Most guests"
          inputMode="numeric"
          maxLength={2}
          required
          hint={`With children. Up to ${GUESTS_PER_ROOM_MAX}.`}
        />
        <FormField
          control={control}
          name="extraAdultFee"
          label="Fee per extra adult"
          inputMode="decimal"
          hint={`Each, per night. Empty: no fee.`}
        />
      </div>
      <p className="text-sm text-muted-foreground" aria-live="polite">
        {example && (
          <>
            {example.sum}
            <strong className="font-semibold text-foreground">{example.total}</strong>.{' '}
            {example.included}.{' '}
          </>
        )}
        Children never pay, but they count toward the most guests. Infants are not counted.
      </p>
    </FormSection>
  );

  const formProps = {
    noValidate: true,
    onSubmit: (event: FormEvent<HTMLFormElement>) => void form.handleSubmit(onSubmit)(event),
    'aria-label': service ? 'Accommodation settings' : 'New accommodation',
  } as const;

  if (page) {
    return (
      <form {...formProps} className={SERVICE_PAGE_GRID}>
        <div className="grid min-w-0 gap-6">
          {details}
          <BedroomsSection control={control} />
          <FormSection layout="page" id="stay-times" title="Check-in and check-out">
            {times}
            {address}
          </FormSection>
        </div>
        <div className="grid min-w-0 gap-6">
          {prices}
          {guests}
          <HouseRulesSection control={control} />
        </div>
        <div className="min-w-0 lg:col-span-2">
          <AmenitiesSection control={control} />
        </div>
        <div className="grid gap-3 rounded-xl border bg-card px-4 py-3 lg:col-span-2">
          {error && <Notice tone="error">{error}</Notice>}
          <div className="flex flex-wrap items-center justify-end gap-3">
            <p className="mr-auto text-sm text-muted-foreground">
              Everything from Details to Amenities saves here.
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
      {guests}
      {prices}
      <p className="text-sm text-muted-foreground">
        After you create it, use its page to add season prices, such as Christmas or Holy Week, its
        beds, amenities and house rules.
      </p>
      {error && <Notice tone="error">{error}</Notice>}
      <div className="flex justify-end gap-2">
        {cancel}
        <Button type="submit" disabled={pending}>
          {pending ? 'Please wait…' : 'Create accommodation'}
        </Button>
      </div>
    </form>
  );
}
