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
  /** The field in the form's Zod schema. Also the input's id and name. */
  name: Path<TValues>;
  label: string;
  /** Only for screen readers, in a list of rows whose title says what they are. */
  hideLabel?: boolean;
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
  label,
  hideLabel = false,
  hint,
  labelAction,
  ...inputProps
}: FormFieldProps<TValues, TTransformed>) {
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
            <div className={hideLabel ? 'sr-only' : 'flex items-center justify-between gap-2'}>
              <FieldLabel htmlFor={name}>{label}</FieldLabel>
              {labelAction}
            </div>
            <Input
              {...inputProps}
              {...field}
              id={name}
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
