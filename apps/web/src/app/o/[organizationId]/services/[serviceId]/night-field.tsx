'use client';

import type { ReactNode } from 'react';
import { DayPicker } from '@/components/day-picker';
import { FieldError } from '@/components/ui/field';

/** A night to pick, with its label, hint and error (boards StayBlock and StayService). */
export function NightField({
  label,
  hint,
  error,
  ...picker
}: {
  label: string;
  hint?: ReactNode;
  error?: string | undefined;
  value: string;
  first: string;
  last: string;
  onPick: (date: string) => void;
}) {
  return (
    <div className="grid content-start gap-2">
      <span aria-hidden="true" className="text-sm font-medium">
        {label}
      </span>
      <DayPicker label={label} {...picker} />
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      {error && <FieldError errors={[{ message: error }]} />}
    </div>
  );
}
