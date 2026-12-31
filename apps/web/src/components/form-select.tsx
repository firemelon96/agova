'use client';

import type { ReactNode } from 'react';
import { Controller, type Control, type FieldValues, type Path } from 'react-hook-form';
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

interface FormSelectProps<TValues extends FieldValues, TTransformed = TValues> {
  control: Control<TValues, unknown, TTransformed>;
  name: Path<TValues>;
  label: string;
  options: readonly { value: string; label: ReactNode }[];
  /** Shown while nothing is picked, such as "Pick one". */
  placeholder?: string;
  hint?: ReactNode;
  required?: boolean;
}

/** A labelled shadcn Select bound to React Hook Form, like FormField for text inputs. */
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
            <Select
              name={field.name}
              value={String(field.value ?? '')}
              onValueChange={field.onChange}
              required={required}
            >
              <SelectTrigger
                ref={field.ref}
                id={name}
                onBlur={field.onBlur}
                aria-invalid={fieldState.invalid}
                aria-describedby={describedBy}
              >
                <SelectValue placeholder={placeholder ?? 'Pick one'} />
              </SelectTrigger>
              <SelectContent>
                {options.map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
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
