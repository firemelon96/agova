'use client';

import { Minus, Plus } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Control, Path } from 'react-hook-form';
import { FormField } from '@/components/form-field';
import { FormSelect } from '@/components/form-select';
import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import { FieldSet } from '@/components/ui/field';
import { BOOKING_SOURCES, sourceLabel } from '@/lib/bookings';
import { cn } from '@/lib/utils';

// What the New booking steps of a rental (ADR-0021) and of a room (ADR-0022) share.

export const CHOICE =
  'flex gap-3 rounded-xl border px-3.5 py-3 text-sm has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring';
export const CHOSEN = 'border-primary bg-primary/5 ring-1 ring-primary';

/** The steps' bars and titles; on a phone only their numbers. */
export function StepList({
  steps,
  index,
}: {
  steps: readonly { id: string; title: string }[];
  index: number;
}) {
  return (
    <ol
      aria-label="Steps"
      className="-mx-6 grid grid-cols-4 gap-1.5 border-b px-6 pb-4"
      data-testid="steps"
    >
      {steps.map((s, i) => (
        <li
          key={s.id}
          aria-current={i === index ? 'step' : undefined}
          className="grid content-start gap-1.5"
        >
          <span
            aria-hidden="true"
            className={cn('h-1 rounded-full', i <= index ? 'bg-primary' : 'bg-muted')}
          />
          <span
            className={cn(
              'text-xs',
              i === index ? 'font-semibold text-foreground' : 'text-muted-foreground',
            )}
          >
            <span className="sm:hidden">{i + 1}</span>
            <span className="hidden sm:inline">
              {i + 1}. {s.title}
            </span>
          </span>
        </li>
      ))}
    </ol>
  );
}

export function Stepper({
  label,
  hint,
  value,
  min,
  max,
  onChange,
  testId,
}: {
  label: string;
  hint: string;
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
  testId: string;
}) {
  return (
    <div className="flex items-center justify-between gap-4">
      <span>
        <span className="block font-medium">{label}</span>
        <span className="block text-xs text-muted-foreground">{hint}</span>
      </span>
      <span className="inline-flex items-center gap-1">
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="rounded-full"
          aria-label={`One fewer: ${label.toLowerCase()}`}
          disabled={value <= min}
          onClick={() => onChange(value - 1)}
        >
          <Minus aria-hidden />
        </Button>
        <output
          aria-live="polite"
          aria-label={label}
          className="w-10 text-center text-base font-semibold tabular-nums"
          data-testid={testId}
        >
          {value}
        </output>
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="rounded-full"
          aria-label={`One more: ${label.toLowerCase()}`}
          disabled={value >= max}
          onClick={() => onChange(value + 1)}
        >
          <Plus aria-hidden />
        </Button>
      </span>
    </div>
  );
}

/** The guest's fields, the same in both forms. */
interface GuestValues {
  guestName: string;
  guestPhone: string;
  guestEmail: string;
  source: string;
  sourceNote: string;
}

/** Who is booking and where the booking came from. */
export function GuestStep<T extends GuestValues, O>({
  control,
}: {
  control: Control<T, unknown, O>;
}) {
  const name = (field: keyof GuestValues) => field as Path<T>;
  return (
    <div className="grid gap-5">
      <FieldSet>
        <legend className="sr-only">Guest</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            control={control}
            name={name('guestName')}
            label="Name"
            autoComplete="off"
            required
          />
          <FormField
            control={control}
            name={name('guestPhone')}
            label="Phone"
            type="tel"
            autoComplete="off"
            required
          />
          <FormField
            control={control}
            name={name('guestEmail')}
            label="Email"
            type="email"
            autoComplete="off"
            hint="Optional."
          />
        </div>
      </FieldSet>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormSelect
          control={control}
          name={name('source')}
          label="Came from"
          placeholder="Pick one"
          required
          options={BOOKING_SOURCES.map((s) => ({ value: s, label: sourceLabel(s) }))}
        />
        <FormField
          control={control}
          name={name('sourceNote')}
          label="Hotel, agent or note"
          hint="Optional."
        />
      </div>
    </div>
  );
}

export function Retry({ children, onRetry }: { children: ReactNode; onRetry: () => void }) {
  return (
    <div className="grid justify-items-start gap-2">
      <Notice tone="error">{children}</Notice>
      <Button type="button" variant="outline" size="sm" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}
