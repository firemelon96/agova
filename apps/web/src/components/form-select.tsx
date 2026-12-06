'use client';

import type { ReactNode } from 'react';
import { Controller, type Control, type FieldValues, type Path } from 'react-hook-form';
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field';

interface FormSelectProps<TValues extends FieldValues, TTransformed = TValues> {
  control: Control<TValues, unknown, TTransformed>;
  name: Path<TValues>;
  label: string;
  options: readonly { value: string; label: string }[];
  /** The empty first option, such as "Pick one". */
  placeholder?: string;
  hint?: ReactNode;
  required?: boolean;
}

/** A labelled native select bound to React Hook Form, like FormField for text inputs. */
export function FormSelect<TValues extends FieldValues, TTransformed = TValues>({
  control,
  name,
  label,
  options,
  placeholder,
  hint,
  required,
}: FormSelectProps<TValues, TTransformed>) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => {
        const hintId = hint ? `${name}-hint` : undefined;
        const errorId = fieldState.error ? `${name}-error` : undefined;
        const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined;
        return (
          <Field data-invalid={fieldState.invalid} className="gap-2">
            <FieldLabel htmlFor={name}>{label}</FieldLabel>
            <select
              {...field}
              value={String(field.value ?? '')}
              id={name}
              required={required}
              aria-invalid={fieldState.invalid}
              aria-describedby={describedBy}
              className="h-9 w-full min-w-0 rounded-md border border-input bg-transparent px-2 text-base shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-invalid:border-destructive md:text-sm dark:bg-input/30"
            >
              {placeholder !== undefined && <option value="">{placeholder}</option>}
              {options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
            {hint && (
              <FieldDescription id={hintId} className="text-xs">
                {hint}
              </FieldDescription>
            )}
            <FieldError id={errorId} errors={[fieldState.error]} />
          </Field>
        );
      }}
    />
  );
}
