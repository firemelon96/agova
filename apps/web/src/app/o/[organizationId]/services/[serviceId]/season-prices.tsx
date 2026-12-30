'use client';

import {
  EMPTY_SEASON_FORM,
  SCHEDULE_AHEAD_MAX_DAYS,
  SEASON_NAME_MAX_LENGTH,
  parseMoneyInput,
  seasonFormSchema,
  seasonNights,
  seasonToFormValues,
  type AccommodationSettings,
  type SeasonFormOutput,
  type SeasonFormValues,
  type ServiceSeason,
} from '@agova/validation';
import { zodResolver } from '@hookform/resolvers/zod';
import { Plus } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { DayPicker } from '@/components/day-picker';
import { FormField } from '@/components/form-field';
import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { FieldDescription, FieldError, FieldLegend, FieldSet } from '@/components/ui/field';
import { seasonCheckOutHint, seasonLine, shortMoney } from '@/lib/accommodation';
import { apiErrorMessage, apiRequest } from '@/lib/api-client';
import { addDays } from '@/lib/departures';
import { notify } from '@/lib/notify';

interface SeasonPricesProps {
  organizationId: string;
  serviceId: string;
  serviceName: string;
  currency: string;
  today: string;
  accommodation: AccommodationSettings;
  /** Owners and admins change them; staff see them. */
  canManage: boolean;
}

/**
 * A listing's season prices (ADR-0022 decision 6; StayService and StaySeason boards): nights with
 * their own price. Each saves on its own; bookings already made keep their price.
 */
export function SeasonPrices(props: SeasonPricesProps) {
  const { organizationId, serviceId, serviceName, currency, accommodation, canManage } = props;
  const router = useRouter();
  // The season in the dialog: 'new', or the one being edited.
  const [editing, setEditing] = useState<ServiceSeason | 'new' | null>(null);
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState<ServiceSeason | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const { seasons, nightlyPrice } = accommodation;
  const path =
    `/api/v1/organizations/${encodeURIComponent(organizationId)}/services/${encodeURIComponent(serviceId)}/seasons` as const;

  async function remove() {
    if (!removing) return;
    setSaving(true);
    setRemoveError(null);
    try {
      const res = await apiRequest(`${path}/${removing.id}`, 'DELETE');
      // Already gone, removed by someone else: the list is read again.
      if (!res.ok && res.status !== 404) {
        setRemoveError(await apiErrorMessage(res));
        return;
      }
      notify.success('Season removed.');
      setRemoving(null);
      router.refresh();
    } catch {
      notify.networkError();
    } finally {
      setSaving(false);
    }
  }

  return (
    <section
      aria-labelledby="season-prices"
      className="grid min-w-0 gap-4 rounded-xl border bg-card p-4 text-card-foreground sm:p-6"
      data-testid="season-prices"
    >
      <div className="flex flex-col items-start gap-3 sm:flex-row sm:justify-between">
        <div className="grid gap-1">
          <h2 id="season-prices" className="text-base font-semibold">
            Season prices
          </h2>
          <p className="text-sm text-muted-foreground">
            A different price for some nights. Every other night is{' '}
            {shortMoney(nightlyPrice, currency)}. Where two overlap, the shorter one sets the price.
          </p>
        </div>
        {canManage && (
          <Button variant="outline" className="shrink-0" onClick={() => setEditing('new')}>
            <Plus aria-hidden /> Add a season
          </Button>
        )}
      </div>
      {seasons.length === 0 ? (
        <p className="text-sm text-muted-foreground">None yet.</p>
      ) : (
        <ul className="divide-y border-t">
          {seasons.map((season) => (
            <li
              key={season.id}
              className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"
            >
              <span className="grid min-w-0 flex-[1_1_220px] gap-0.5">
                <span className="font-medium break-words">{season.name}</span>
                <span className="text-xs text-muted-foreground">{seasonLine(season, seasons)}</span>
              </span>
              <span className="tabular-nums">
                <span className="font-medium">{shortMoney(season.nightlyPrice, currency)}</span>{' '}
                <span className="text-muted-foreground">a night</span>
              </span>
              {canManage && (
                <span className="flex gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    aria-label={`Edit ${season.name}`}
                    onClick={() => setEditing(season)}
                  >
                    Edit
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    aria-label={`Remove ${season.name}`}
                    onClick={() => {
                      setRemoveError(null);
                      setRemoving(season);
                    }}
                  >
                    Remove
                  </Button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      <Dialog open={editing !== null} onOpenChange={(open) => !open && !saving && setEditing(null)}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-[560px]">
          <DialogHeader>
            <DialogTitle>Season price</DialogTitle>
            <DialogDescription>{serviceName}</DialogDescription>
          </DialogHeader>
          {editing !== null && (
            <SeasonForm
              {...props}
              path={path}
              season={editing === 'new' ? null : editing}
              onSaving={setSaving}
              onDone={() => setEditing(null)}
            />
          )}
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title={`Remove ${removing?.name ?? 'this season'}?`}
        description="Its nights go back to the normal price, or to a longer season’s. Bookings already made keep their price."
        confirmLabel="Remove season"
        pending={saving}
        onConfirm={() => void remove()}
        error={removeError && <Notice tone="error">{removeError}</Notice>}
      />
    </section>
  );
}

function SeasonForm({
  path,
  season,
  currency,
  today,
  accommodation,
  onSaving,
  onDone,
}: SeasonPricesProps & {
  path: `/api/v1/${string}`;
  season: ServiceSeason | null;
  onSaving: (saving: boolean) => void;
  onDone: () => void;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const form = useForm<SeasonFormValues, unknown, SeasonFormOutput>({
    resolver: zodResolver(seasonFormSchema),
    defaultValues: season ? seasonToFormValues(season) : EMPTY_SEASON_FORM,
  });
  const { errors, isSubmitted, isSubmitting } = form.formState;
  const [firstNight, lastNight, priceText] = useWatch({
    control: form.control,
    name: ['firstNight', 'lastNight', 'nightlyPrice'],
  });
  // A season already begun keeps its first night in the calendar.
  const earliest = season && season.firstNight < today ? season.firstNight : today;
  const latest = addDays(today, SCHEDULE_AHEAD_MAX_DAYS);
  const { adultsIncluded, extraAdultFee, nightlyPrice } = accommodation;
  const nights = firstNight && lastNight ? seasonNights({ firstNight, lastNight }) : 0;
  const price = parseMoneyInput(priceText);

  function setDay(name: 'firstNight' | 'lastNight', date: string) {
    form.setValue(name, date, { shouldValidate: isSubmitted });
    setError(null);
  }

  async function onSubmit(values: SeasonFormOutput) {
    setError(null);
    onSaving(true);
    try {
      const res = season
        ? await apiRequest(`${path}/${season.id}`, 'PUT', values)
        : await apiRequest(path, 'POST', values);
      if (!res.ok) {
        setError(await apiErrorMessage(res));
        return;
      }
      notify.success('Season saved.');
      onDone();
      router.refresh();
    } catch {
      notify.networkError();
    } finally {
      onSaving(false);
    }
  }

  return (
    <form
      method="post"
      noValidate
      onSubmit={(e) => void form.handleSubmit(onSubmit)(e)}
      aria-label="Season price"
      aria-busy={isSubmitting}
      className="grid min-w-0 gap-5"
    >
      <FormField
        control={form.control}
        name="name"
        idPrefix="season-"
        label="Name"
        maxLength={SEASON_NAME_MAX_LENGTH}
        required
        hint="Your team sees this name. Guests see only the price."
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <FieldSet data-invalid={errors.firstNight !== undefined} className="gap-2">
          <FieldLegend variant="label">First night</FieldLegend>
          <DayPicker
            label="First night"
            value={firstNight}
            first={earliest}
            last={latest}
            onPick={(date) => {
              setDay('firstNight', date);
              if (lastNight !== '' && lastNight < date) setDay('lastNight', '');
            }}
          />
          <FieldError errors={[errors.firstNight]} />
        </FieldSet>
        <FieldSet data-invalid={errors.lastNight !== undefined} className="gap-2">
          <FieldLegend variant="label">Last night</FieldLegend>
          <DayPicker
            label="Last night"
            value={lastNight}
            first={firstNight === '' ? earliest : firstNight}
            last={latest}
            onPick={(date) => setDay('lastNight', date)}
          />
          {lastNight !== '' && (
            <FieldDescription className="text-xs">{seasonCheckOutHint(lastNight)}</FieldDescription>
          )}
          <FieldError errors={[errors.lastNight]} />
        </FieldSet>
      </div>
      <FormField
        control={form.control}
        name="nightlyPrice"
        idPrefix="season-"
        label={`Price per night (${currency})`}
        inputMode="decimal"
        required
        hint={`With the ${adultsIncluded === 1 ? '1 adult' : `${adultsIncluded} adults`} included.${
          extraAdultFee > 0
            ? ` The extra adult fee stays ${shortMoney(extraAdultFee, currency)}.`
            : ''
        }`}
      />
      {nights > 0 && typeof price === 'number' && (
        <p
          className="rounded-lg bg-info-subtle px-3 py-2.5 text-sm text-info-text"
          aria-live="polite"
        >
          <strong className="font-semibold">
            {nights} {nights === 1 ? 'night' : 'nights'} at {shortMoney(price, currency)}
          </strong>{' '}
          instead of {shortMoney(nightlyPrice, currency)}.
        </p>
      )}
      <p className="text-sm text-muted-foreground">
        Bookings already made keep their price. If this overlaps a longer season, this price is
        used. Add it again for next year.
      </p>
      {error && <Notice tone="error">{error}</Notice>}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone} disabled={isSubmitting}>
          Cancel
        </Button>
        <Button type="submit" disabled={isSubmitting}>
          {isSubmitting ? 'Please wait…' : 'Save season'}
        </Button>
      </DialogFooter>
    </form>
  );
}
