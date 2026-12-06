import type { ComponentProps, ReactNode } from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

interface FormFieldProps extends Omit<ComponentProps<typeof Input>, 'id' | 'name'> {
  name: string;
  label: string;
  /** Shown under the input and linked to it for screen readers. */
  hint?: ReactNode;
  /** Shown at the end of the label row, such as a "Forgot your password?" link. */
  labelAction?: ReactNode;
}

/** A labelled input. The input's id and name are both `name`. */
export function FormField({ name, label, hint, labelAction, ...inputProps }: FormFieldProps) {
  const hintId = hint ? `${name}-hint` : undefined;
  return (
    <div className="grid gap-2">
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor={name}>{label}</Label>
        {labelAction}
      </div>
      <Input id={name} name={name} aria-describedby={hintId} {...inputProps} />
      {hint && (
        <p id={hintId} className="text-xs text-muted-foreground">
          {hint}
        </p>
      )}
    </div>
  );
}
