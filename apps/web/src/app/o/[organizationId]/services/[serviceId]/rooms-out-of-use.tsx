'use client';

import {
  RENTAL_OUTAGE_NOTE_MAX_LENGTH,
  rentalOutageClashResponseSchema,
  roomOutageFormSchema,
  SCHEDULE_AHEAD_MAX_DAYS,
  type RentalOutage,
  type RentalOutageClash,
  type RoomOutageFormOutput,
  type RoomOutageFormValues,
} from '@agova/validation';
import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'next/navigation';
import { useMemo, useRef, useState } from 'react';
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
import { addDays, todayIn } from '@/lib/departures';
import { notify } from '@/lib/notify';
import { shortDate } from '@/lib/rental-outages';
import { ROOM_CLASH_WORDS, roomCountLabel, roomsLeftLine, roomsOutLabel } from '@/lib/stay-booking';
import { NightField } from './night-field';
import { OutageClashAlert } from './outage-clash-alert';

interface RoomsOutOfUseProps {
  organizationId: string;
  serviceId: string;
  serviceName: string;
  roomCount: number;
  /** An archived listing's rooms can be put back, but no more taken out. */
  archived: boolean;
  timezone: string;
  /** Out now or planned, soonest first; null when they could not be loaded. */
  outages: RentalOutage[] | null;
}

/**
 * An accommodation's rooms out of use, for everyone on the team (ADR-0022 decision 9; board
 * StayService): for repairs, or rooms sold on another site.
 */
export function RoomsOutOfUse(props: RoomsOutOfUseProps) {
  const { organizationId, serviceId, outages, archived } = props;
  const router = useRouter();
  const [ending, setEnding] = useState<string | null>(null);
  const path =
    `/api/v1/organizations/${encodeURIComponent(organizationId)}/services/${encodeURIComponent(serviceId)}/outages` as const;

  async function end(outage: RentalOutage) {
    setEnding(outage.id);
    try {
      const res = await apiRequest(`${path}/${outage.id}`, 'DELETE');
      if (res.ok) {
        notify.success(
          outage.state === 'PLANNED'
            ? 'Planned nights out of use removed.'
            : `${roomCountLabel(outage.count)} back in use.`,
        );
      } else {
        notify.error(await apiErrorMessage(res));
      }
      // Also after a refusal: someone else may have put them back already.
      router.refresh();
    } catch {
      notify.networkError();
    } finally {
      setEnding(null);
    }
  }

  return (
    <section
      aria-labelledby="rooms-out"
      className="grid min-w-0 gap-3 rounded-xl border bg-card p-4 text-card-foreground sm:p-6"
      data-testid="out-of-use"
    >
      <div className="flex flex-col items-start gap-3 sm:flex-row sm:justify-between">
        <div className="grid gap-1">
          <h2 id="rooms-out" className="text-base font-semibold">
            Rooms out of use
          </h2>
          <p className="text-sm text-muted-foreground">
            For repairs, or rooms you sell on Airbnb, Agoda or Booking.com. Nobody can book them
            here.
          </p>
        </div>
        {!archived && outages && <TakeRoomsOutDialog {...props} path={path} outages={outages} />}
      </div>
      {outages === null ? (
        <Notice tone="error">
          We could not load the rooms out of use right now. Please try again shortly.
        </Notice>
      ) : (
        outages.length > 0 && (
          <ul className="divide-y border-t">
            {outages.map((o) => (
              <li key={o.id} className="flex items-center justify-between gap-3 py-3">
                <span className="grid min-w-0 text-sm">
                  <span className="font-medium">{roomsOutLabel(o)}</span>
                  {o.note && (
                    <span className="text-xs break-words text-muted-foreground">{o.note}</span>
                  )}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="max-sm:h-11"
                  disabled={ending !== null}
                  aria-label={`${o.state === 'PLANNED' ? 'Remove' : 'Back in use'}: ${roomsOutLabel(o)}`}
                  onClick={() => void end(o)}
                >
                  {ending === o.id
                    ? 'Please wait…'
                    : o.state === 'PLANNED'
                      ? 'Remove'
                      : 'Back in use'}
                </Button>
              </li>
            ))}
          </ul>
        )
      )}
    </section>
  );
}

type TakeRoomsOutProps = RoomsOutOfUseProps & {
  /** The listing's outages in the API. */
  path: `/api/v1/${string}`;
  outages: RentalOutage[];
};

/** "Take rooms out of use" (board StayBlock): whole nights, from the first to the last. */
function TakeRoomsOutDialog(props: TakeRoomsOutProps) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  return (
    <Dialog open={open} onOpenChange={(next) => (next || !saving) && setOpen(next)}>
      <DialogTrigger asChild>
        <Button variant="outline" className="shrink-0 max-sm:h-11">
          Take out of use
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-[560px]">
        <DialogHeader>
          <DialogTitle>Take rooms out of use</DialogTitle>
          <DialogDescription>
            {props.serviceName}. Guests and staff can’t book what you take out.
          </DialogDescription>
        </DialogHeader>
        <TakeRoomsOutForm {...props} onSaving={setSaving} onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

function TakeRoomsOutForm({
  path,
  organizationId,
  roomCount,
  timezone,
  outages,
  onSaving,
  onDone,
}: TakeRoomsOutProps & { onSaving: (saving: boolean) => void; onDone: () => void }) {
  const router = useRouter();
  const schema = useMemo(() => roomOutageFormSchema(roomCount), [roomCount]);
  const [error, setError] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<{ clash: RentalOutageClash; count: number } | null>(null);
  const [today] = useState(() => todayIn(timezone));
  // The same request sent again, such as after a lost answer, keeps its key: they go out once.
  const sent = useRef<{ key: string; content: string } | null>(null);
  const form = useForm<RoomOutageFormValues, unknown, RoomOutageFormOutput>({
    resolver: zodResolver(schema),
    defaultValues: { count: '1', firstNight: '', lastNight: '', note: '' },
  });
  const pending = form.formState.isSubmitting;
  const { errors, isSubmitted } = form.formState;
  const [countText, firstNight, lastNight] = useWatch({
    control: form.control,
    name: ['count', 'firstNight', 'lastNight'],
  });
  const latest = addDays(today, SCHEDULE_AHEAD_MAX_DAYS);
  const count = /^\d{1,3}$/.test(countText) ? Number(countText) : 0;
  // A refusal is about the number asked for; another number may do.
  const clash = refusal?.count === count ? refusal.clash : null;
  const line = roomsLeftLine({ outages, roomCount, rooms: count, firstNight, lastNight });

  /** Sets a night. What the last refusal said no longer fits. */
  function set(name: 'firstNight' | 'lastNight', value: string) {
    form.setValue(name, value, { shouldValidate: isSubmitted });
    setRefusal(null);
    setError(null);
  }

  async function onSubmit(values: RoomOutageFormOutput) {
    setError(null);
    setRefusal(null);
    onSaving(true);
    const content = JSON.stringify(values);
    if (sent.current?.content !== content) sent.current = { key: crypto.randomUUID(), content };
    try {
      const res = await apiRequest(path, 'POST', { idempotencyKey: sent.current.key, ...values });
      if (!res.ok) {
        const refused =
          res.status === 409
            ? rentalOutageClashResponseSchema.safeParse(await res.clone().json())
            : null;
        if (refused?.success) setRefusal({ clash: refused.data.clash, count: values.count });
        else setError(await apiErrorMessage(res));
        return;
      }
      notify.success(`${roomCountLabel(values.count)} out of use.`);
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
      aria-label="Take rooms out of use"
      aria-busy={pending}
      className="grid min-w-0 gap-5"
    >
      <FormField
        control={form.control}
        name="count"
        idPrefix="rooms-out-"
        label="How many rooms"
        inputMode="numeric"
        maxLength={3}
        required
        className="max-sm:h-11"
        hint={`You have ${roomCount}.`}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <NightField
          label="First night"
          value={firstNight}
          first={today}
          last={latest}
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
          last={latest}
          error={errors.lastNight?.message}
          hint={
            lastNight && `Back in use on ${shortDate(addDays(lastNight, 1)).replace(/^\w+, /, '')}.`
          }
          onPick={(date) => set('lastNight', date)}
        />
      </div>
      <FormField
        control={form.control}
        name="note"
        idPrefix="rooms-out-"
        label="Note (optional)"
        maxLength={RENTAL_OUTAGE_NOTE_MAX_LENGTH}
        className="max-sm:h-11"
        hint="Only your team sees this."
      />
      {clash ? (
        <OutageClashAlert
          clash={clash}
          words={ROOM_CLASH_WORDS}
          bookingsHref={`/o/${organizationId}/bookings`}
          onLastDate={(last) => set('lastNight', last)}
        />
      ) : (
        line && (
          <p
            className="rounded-lg bg-info-subtle px-3 py-2.5 text-sm text-info-text"
            aria-live="polite"
            data-testid="outage-afterwards"
          >
            {line.out} <strong className="font-semibold">{line.left}</strong>
          </p>
        )
      )}
      <p className="text-sm text-muted-foreground">
        Kumpas doesn’t update Airbnb, Agoda or Booking.com. When a room sells there, take it out of
        use here. When it sells here, close it there.
      </p>
      {error && <Notice tone="error">{error}</Notice>}
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline" className="max-sm:h-11" disabled={pending}>
            Cancel
          </Button>
        </DialogClose>
        <Button type="submit" className="max-sm:h-11" disabled={pending}>
          {pending ? 'Please wait…' : count > 0 ? `Take ${count} out of use` : 'Take out of use'}
        </Button>
      </DialogFooter>
    </form>
  );
}
