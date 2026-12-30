'use client';

import type { ComponentProps, ReactNode } from 'react';
import { Controller, type Control, type FieldValues, type Path } from 'react-hook-form';
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';

type InputProps = Omit<
  ComponentProps<typeof Input>,
  'id' | 'name' | 'value' | 'defaultValue' | 'onChange' | 'onBlur' | 'ref'
>;

interface FormFieldProps<TValues extends FieldValues, TTransformed = TValues> extends InputProps {
  /** The form's `control`, from `useForm`. */
  control: Control<TValues, unknown, TTransformed>;
  /** The field in the form's Zod schema. Also the input's name, and its id. */
  name: Path<TValues>;
  /** Before the id, for a form shown over another one that has a field of the same name. */
  idPrefix?: string;
  label: string;
  /** Shown under the input and linked to it for screen readers. */
  hint?: ReactNode;
  /** Shown at the end of the label row, such as a "Forgot your password?" link. */
  labelAction?: ReactNode;
}

/**
 * A labelled text input bound to React Hook Form (docs/design-system.md, Forms). The error from
 * the form's Zod schema appears under the input, is announced (role="alert"), and marks the input
 * invalid for assistive technology.
 */
export function FormField<TValues extends FieldValues, TTransformed = TValues>({
  control,
  name,
  idPrefix = '',
  label,
  hint,
  labelAction,
  ...inputProps
}: FormFieldProps<TValues, TTransformed>) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => {
        const id = `${idPrefix}${name}`;
        const hintId = hint ? `${id}-hint` : undefined;
        const errorId = fieldState.error ? `${id}-error` : undefined;
        const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined;
        return (
          <Field data-invalid={fieldState.invalid} className="gap-2">
            <div className="flex items-center justify-between gap-2">
              <FieldLabel htmlFor={id}>{label}</FieldLabel>
              {labelAction}
            </div>
            <Input
              {...inputProps}
              {...field}
              id={id}
              aria-invalid={fieldState.invalid}
              aria-describedby={describedBy}
            />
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
