'use client';

import {
  CLOSED_DATE_NOTE_MAX_LENGTH,
  closeNightsFormSchema,
  type ClosedDate,
  type CloseNightsFormOutput,
  type CloseNightsFormValues,
} from '@agova/validation';
import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { FormField } from '@/components/form-field';
import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { apiErrorMessage, apiRequest } from '@/lib/api-client';
import { formatLocalDate } from '@/lib/departures';
import { notify } from '@/lib/notify';
import { NightField } from './night-field';

interface ClosedNightsProps {
  organizationId: string;
  serviceId: string;
  today: string;
  /** The last night that can be closed: as far ahead as the closed nights were read. */
  last: string;
  /** Null when they could not be loaded. */
  closedNights: ClosedDate[] | null;
}

/**
 * An accommodation's closed nights, for owners and admins (ADR-0022 decision 8; board
 * StayService): no new stay includes one, and stays already booked are kept.
 */
export function ClosedNights({
  organizationId,
  serviceId,
  today,
  last,
  closedNights,
}: ClosedNightsProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [opening, setOpening] = useState<string | null>(null);
  const path = (night: string) =>
    `/api/v1/organizations/${encodeURIComponent(organizationId)}/services/${encodeURIComponent(serviceId)}/closed-dates/${night}` as const;

  async function reopen(night: string) {
    setOpening(night);
    try {
      const res = await apiRequest(path(night), 'DELETE');
      if (res.ok) notify.success(`The night of ${formatLocalDate(night)} is open again.`);
      else notify.error(await apiErrorMessage(res));
      router.refresh();
    } catch {
      notify.networkError();
    } finally {
      setOpening(null);
    }
  }

  return (
    <section
      aria-labelledby="closed-nights"
      className="grid min-w-0 gap-3 rounded-xl border bg-card p-4 text-card-foreground sm:p-6"
      data-testid="closed-nights"
    >
      <div className="flex flex-col items-start gap-3 sm:flex-row sm:justify-between">
        <div className="grid gap-1">
          <h2 id="closed-nights" className="text-base font-semibold">
            Closed nights
          </h2>
          <p className="text-sm text-muted-foreground">
            Nobody can stay on these nights. Guests can still check out that morning, and bookings
            already made stay.
          </p>
        </div>
        {closedNights && (
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger asChild>
              <Button variant="outline" className="shrink-0 max-sm:h-11">
                Close nights
              </Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Close nights</DialogTitle>
                <DialogDescription>
                  Guests and staff cannot book a stay that includes them.
                </DialogDescription>
              </DialogHeader>
              <CloseNightsForm
                path={path}
                today={today}
                last={last}
                onDone={() => {
                  setOpen(false);
                  router.refresh();
                }}
              />
            </DialogContent>
          </Dialog>
        )}
      </div>
      {closedNights === null ? (
        <Notice tone="error">
          We could not load the closed nights right now. Please try again shortly.
        </Notice>
      ) : (
        closedNights.length > 0 && (
          <ul className="max-h-96 divide-y overflow-y-auto border-t">
            {closedNights.map((c) => (
              <li key={c.date} className="flex items-center justify-between gap-3 py-3">
                <span className="grid min-w-0 text-sm">
                  <span className="font-medium">Night of {formatLocalDate(c.date)}</span>
                  {c.note && (
                    <span className="text-xs break-words text-muted-foreground">{c.note}</span>
                  )}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="max-sm:h-11"
                  disabled={opening !== null}
                  aria-label={`Open again: night of ${formatLocalDate(c.date)}`}
                  onClick={() => void reopen(c.date)}
                >
                  {opening === c.date ? 'Please wait…' : 'Open again'}
                </Button>
              </li>
            ))}
          </ul>
        )
      )}
    </section>
  );
}

function CloseNightsForm({
  path,
  today,
  last,
  onDone,
}: {
  path: (night: string) => `/api/v1/${string}`;
  today: string;
  last: string;
  onDone: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const form = useForm<CloseNightsFormValues, unknown, CloseNightsFormOutput>({
    resolver: zodResolver(closeNightsFormSchema),
    defaultValues: { firstNight: '', lastNight: '', note: '' },
  });
  const { errors, isSubmitted, isSubmitting } = form.formState;
  const [firstNight, lastNight] = useWatch({
    control: form.control,
    name: ['firstNight', 'lastNight'],
  });
  const set = (name: 'firstNight' | 'lastNight', value: string) =>
    form.setValue(name, value, { shouldValidate: isSubmitted });

  async function onSubmit(values: CloseNightsFormOutput) {
    setError(null);
    try {
      const res = await apiRequest(path(values.firstNight), 'PUT', {
        note: values.note,
        through: values.lastNight,
      });
      if (!res.ok) {
        setError(await apiErrorMessage(res));
        return;
      }
      notify.success(values.firstNight === values.lastNight ? 'Night closed.' : 'Nights closed.');
      onDone();
    } catch {
      notify.networkError();
    }
  }

  return (
    <form
      method="post"
      noValidate
      onSubmit={(e) => void form.handleSubmit(onSubmit)(e)}
      aria-label="Close nights"
      aria-busy={isSubmitting}
      className="grid min-w-0 gap-5"
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <NightField
          label="First night"
          value={firstNight}
          first={today}
          last={last}
          error={errors.firstNight?.message}
          onPick={(date) => {
            set('firstNight', date);
            if (lastNight === '' || lastNight < date) set('lastNight', date);
          }}
        />
        <NightField
          label="Last night"
          value={lastNight}
          first={firstNight || today}
          last={last}
          error={errors.lastNight?.message}
          onPick={(date) => set('lastNight', date)}
        />
      </div>
      <FormField
        control={form.control}
        name="note"
        idPrefix="closed-"
        label="Note (optional)"
        maxLength={CLOSED_DATE_NOTE_MAX_LENGTH}
        className="max-sm:h-11"
        hint="Only your team sees this."
      />
      {error && <Notice tone="error">{error}</Notice>}
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline" className="max-sm:h-11" disabled={isSubmitting}>
            Cancel
          </Button>
        </DialogClose>
        <Button type="submit" className="max-sm:h-11" disabled={isSubmitting}>
          {isSubmitting ? 'Please wait…' : 'Close nights'}
        </Button>
      </DialogFooter>
    </form>
  );
}
