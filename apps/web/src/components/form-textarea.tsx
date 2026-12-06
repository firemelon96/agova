'use client';

import type { ComponentProps, ReactNode } from 'react';
import { Controller, type Control, type FieldValues, type Path } from 'react-hook-form';
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field';
import { Textarea } from '@/components/ui/textarea';

type TextareaProps = Omit<
  ComponentProps<typeof Textarea>,
  'id' | 'name' | 'value' | 'defaultValue' | 'onChange' | 'onBlur' | 'ref'
>;

interface FormTextareaProps<
  TValues extends FieldValues,
  TTransformed = TValues,
> extends TextareaProps {
  control: Control<TValues, unknown, TTransformed>;
  name: Path<TValues>;
  label: string;
  hint?: ReactNode;
}

/** A labelled multi-line field bound to React Hook Form, like FormField for one-line inputs. */
export function FormTextarea<TValues extends FieldValues, TTransformed = TValues>({
  control,
  name,
  label,
  hint,
  ...textareaProps
}: FormTextareaProps<TValues, TTransformed>) {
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
            <Textarea
              {...textareaProps}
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
