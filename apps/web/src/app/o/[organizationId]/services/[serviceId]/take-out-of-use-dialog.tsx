'use client';

import {
  RENTAL_OUTAGE_NOTE_MAX_LENGTH,
  rentalOutageClashResponseSchema,
  rentalOutageFormSchema,
  SCHEDULE_AHEAD_MAX_DAYS,
  type RentalOutage,
  type RentalOutageClash,
  type RentalOutageFormOutput,
  type RentalOutageFormValues,
} from '@agova/validation';
import { zodResolver } from '@hookform/resolvers/zod';
import { CalendarIcon } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { FormField } from '@/components/form-field';
import { Notice } from '@/components/notice';
import { TextLink } from '@/components/text-link';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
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
import { FieldError, FieldLegend, FieldSet } from '@/components/ui/field';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { apiErrorMessage, apiRequest } from '@/lib/api-client';
import { addDays, formatLocalDate, todayIn } from '@/lib/departures';
import { notify } from '@/lib/notify';
import { fromPickerDate, toPickerDate } from '@/lib/public-dates';
import {
  afterwardsLine,
  clashAdvice,
  clashBookingLine,
  clashHeadline,
  itemsLabel,
  lastDayOutLabel,
  nowLabel,
} from '@/lib/rental-outages';

interface TakeOutOfUseProps {
  /** The rental's outages in the API. */
  path: `/api/v1/${string}`;
  /** The bookings page; a booking's own page is under it. */
  bookingsHref: string;
  serviceName: string;
  itemCount: number;
  timezone: string;
  outages: RentalOutage[];
}

/**
 * "Take out of use" on a rental's page (ADR-0021 decisions 13 to 17; boards OutOfUseTake and
 * OutOfUseClash). It stays open while saving, and when bookings are in the way.
 */
export function TakeOutOfUseDialog(props: TakeOutOfUseProps) {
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
          <DialogTitle>Take out of use</DialogTitle>
          <DialogDescription>
            {props.serviceName}. Guests and staff can’t book what you take out.
          </DialogDescription>
        </DialogHeader>
        <TakeOutOfUseForm {...props} onSaving={setSaving} onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

/** The refusal is long, and may open under the dialog's edge. */
const showRefusal = (alert: HTMLDivElement | null) => alert?.scrollIntoView({ block: 'nearest' });

/** One choice of From or Until, with its day under it when it is chosen. */
function ChoiceCard({
  name,
  label,
  hint,
  checked,
  onChoose,
  children,
}: {
  name: string;
  label: string;
  hint: string;
  checked: boolean;
  onChoose: () => void;
  children?: ReactNode;
}) {
  return (
    <div className="rounded-lg border bg-card text-sm has-checked:border-primary has-checked:bg-primary/5 has-checked:ring-1 has-checked:ring-primary has-[input:focus-visible]:ring-[3px] has-[input:focus-visible]:ring-ring/50">
      <label className="flex cursor-pointer items-start gap-3 p-3">
        <input
          type="radio"
          name={name}
          checked={checked}
          onChange={onChoose}
          className="mt-0.5 accent-primary"
        />
        <span className="grid gap-0.5">
          <span className="font-medium">{label}</span>
          <span className="text-muted-foreground">{hint}</span>
        </span>
      </label>
      {checked && children && <div className="px-3 pb-3 sm:pl-9">{children}</div>}
    </div>
  );
}

function DayPicker({
  label,
  value,
  first,
  last,
  onPick,
}: {
  /** Read before the day, such as "First day out". */
  label: string;
  value: string;
  first: string;
  last: string;
  onPick: (date: string) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    // Modal, so a calendar taller than the screen scrolls inside the dialog.
    <Popover modal open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          className="w-full justify-start font-normal max-sm:h-11"
        >
          <CalendarIcon aria-hidden="true" />
          <span className="sr-only">{label}: </span>
          {value === '' ? 'Pick a day' : formatLocalDate(value)}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="max-h-(--radix-popover-content-available-height) w-auto overflow-y-auto p-0"
        align="start"
      >
        <Calendar
          mode="single"
          selected={value === '' ? undefined : toPickerDate(value)}
          defaultMonth={toPickerDate(value === '' ? first : value)}
          startMonth={toPickerDate(first)}
          endMonth={toPickerDate(last)}
          disabled={[{ before: toPickerDate(first) }, { after: toPickerDate(last) }]}
          onSelect={(day) => {
            if (day) onPick(fromPickerDate(day));
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

function TakeOutOfUseForm({
  path,
  bookingsHref,
  itemCount,
  timezone,
  outages,
  onSaving,
  onDone,
}: TakeOutOfUseProps & { onSaving: (saving: boolean) => void; onDone: () => void }) {
  const router = useRouter();
  const schema = useMemo(() => rentalOutageFormSchema(itemCount), [itemCount]);
  const [error, setError] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<{ clash: RentalOutageClash; count: number } | null>(null);
  // When the dialog opened; the API uses its own clock.
  const [opened] = useState(() => new Date());
  // The same request sent again, such as after a lost answer, keeps its key: they go out once.
  const sent = useRef<{ key: string; content: string } | null>(null);
  const form = useForm<RentalOutageFormValues, unknown, RentalOutageFormOutput>({
    resolver: zodResolver(schema),
    defaultValues: {
      count: '1',
      from: 'NOW',
      startDate: '',
      until: 'NOTICE',
      lastDate: '',
      note: '',
    },
  });
  const pending = form.formState.isSubmitting;
  const { errors, isSubmitted } = form.formState;
  const [countText, from, startDate, until, lastDate] = useWatch({
    control: form.control,
    name: ['count', 'from', 'startDate', 'until', 'lastDate'],
  });
  const today = todayIn(timezone, opened);
  const latest = addDays(today, SCHEDULE_AHEAD_MAX_DAYS);
  const count = /^\s*\d{1,3}\s*$/.test(countText) ? Number(countText) : 0;
  // A refusal is about the number asked for; another number may do.
  const clash = refusal?.count === count ? refusal.clash : null;
  const line =
    from === 'DAY' && startDate === ''
      ? null
      : afterwardsLine({
          outages,
          itemCount,
          count,
          startDate: from === 'DAY' ? startDate : null,
        });

  /** Sets a choice or a day. What the last refusal said no longer fits. */
  function set(name: 'from' | 'startDate' | 'until' | 'lastDate', value: string) {
    form.setValue(name, value, { shouldValidate: isSubmitted });
    setRefusal(null);
    setError(null);
  }

  async function onSubmit(values: RentalOutageFormOutput) {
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
      notify.success(
        values.startDate === null
          ? `${itemsLabel(values.count)} out of use.`
          : `${itemsLabel(values.count)} out of use from ${formatLocalDate(values.startDate)}.`,
      );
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
      aria-label="Take out of use"
      aria-busy={pending}
      className="grid min-w-0 gap-5"
    >
      <FormField
        control={form.control}
        name="count"
        label="How many"
        inputMode="numeric"
        maxLength={3}
        required
        className="max-w-30 max-sm:h-11"
        hint={`You have ${itemCount}. If they come back on different days, add them separately.`}
      />
      <FieldSet data-invalid={errors.startDate !== undefined}>
        <FieldLegend variant="label">From</FieldLegend>
        <div className="grid gap-2 sm:grid-cols-2">
          <ChoiceCard
            name="from"
            label="Now"
            hint={nowLabel(opened, timezone)}
            checked={from === 'NOW'}
            onChoose={() => set('from', 'NOW')}
          />
          <ChoiceCard
            name="from"
            label="A later day"
            hint="From the start of that day"
            checked={from === 'DAY'}
            onChoose={() => set('from', 'DAY')}
          >
            <DayPicker
              label="First day out"
              value={startDate}
              first={addDays(today, 1)}
              last={latest}
              onPick={(date) => {
                set('startDate', date);
                if (lastDate !== '' && lastDate < date) set('lastDate', '');
              }}
            />
          </ChoiceCard>
        </div>
        <FieldError errors={[errors.startDate]} />
      </FieldSet>
      <FieldSet data-invalid={errors.lastDate !== undefined}>
        <FieldLegend variant="label">Until</FieldLegend>
        <div className="grid gap-2 sm:grid-cols-2">
          <ChoiceCard
            name="until"
            label="A last day out"
            hint="Back in use the next day"
            checked={until === 'DAY'}
            onChoose={() => set('until', 'DAY')}
          >
            <DayPicker
              label="Last day out"
              value={lastDate}
              first={from === 'DAY' && startDate !== '' ? startDate : today}
              last={latest}
              onPick={(date) => set('lastDate', date)}
            />
          </ChoiceCard>
          <ChoiceCard
            name="until"
            label="Further notice"
            hint={count > 1 ? 'Until you put them back' : 'Until you put it back'}
            checked={until === 'NOTICE'}
            onChoose={() => set('until', 'NOTICE')}
          />
        </div>
        <FieldError errors={[errors.lastDate]} />
      </FieldSet>
      <FormField
        control={form.control}
        name="note"
        label="Note (optional)"
        maxLength={RENTAL_OUTAGE_NOTE_MAX_LENGTH}
        className="max-sm:h-11"
        hint="Only your team sees this."
      />
      {clash ? (
        <Alert variant="destructive" data-testid="outage-clash" ref={showRefusal}>
          <AlertDescription className="min-w-0 grid-cols-[minmax(0,1fr)] justify-items-stretch gap-2">
            <p>
              <strong className="font-semibold">{clashHeadline(clash)}</strong> Nothing was changed.{' '}
              {clash.bookingCount === 0
                ? 'The others are out of use then.'
                : clash.bookingCount === 1
                  ? 'This booking is in the way:'
                  : 'These bookings are in the way:'}
            </p>
            {clash.bookings.length > 0 && (
              <ul className="divide-y divide-destructive/30 border-t border-destructive/30">
                {clash.bookings.map((b) => (
                  <li key={b.id} className="flex items-center justify-between gap-3 py-2">
                    <span className="grid min-w-0 text-foreground">
                      <span className="font-medium break-words">{b.guestName}</span>
                      <span className="text-xs">{clashBookingLine(b)}</span>
                    </span>
                    {/* A new tab, so what was typed here stays. */}
                    <TextLink
                      href={`${bookingsHref}/${b.id}`}
                      target="_blank"
                      rel="noopener"
                      aria-label={`Open booking of ${b.guestName} in a new tab`}
                      className="shrink-0 underline max-sm:py-3"
                    >
                      Open booking
                    </TextLink>
                  </li>
                ))}
              </ul>
            )}
            {clash.bookingCount > clash.bookings.length && (
              <p>And {clash.bookingCount - clash.bookings.length} more.</p>
            )}
            <p className="text-foreground">{clashAdvice(clash)}</p>
            {clash.lastDate !== null && (
              <Button
                type="button"
                variant="outline"
                className="h-auto min-h-9 justify-self-start whitespace-normal text-foreground max-sm:min-h-11"
                onClick={() => {
                  const last = clash.lastDate;
                  if (last === null) return;
                  set('until', 'DAY');
                  set('lastDate', last);
                }}
              >
                {lastDayOutLabel(clash.lastDate)}
              </Button>
            )}
          </AlertDescription>
        </Alert>
      ) : (
        line && (
          <p
            className="rounded-lg bg-info-subtle px-3 py-2.5 text-sm text-info-text"
            aria-live="polite"
            data-testid="outage-afterwards"
          >
            {line.before}
            <strong className="font-semibold">{line.total}</strong>
            {line.after}
          </p>
        )
      )}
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
