'use client';

import { addMemberRequestSchema, type MemberResponse } from '@agova/validation';
import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import type { z } from 'zod';
import { FormField } from '@/components/form-field';
import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Field, FieldDescription, FieldError, FieldLegend, FieldSet } from '@/components/ui/field';
import { notify } from '@/lib/notify';
import { apiErrorMessage, apiRequest } from '@/lib/api-client';

type AddMemberInput = z.input<typeof addMemberRequestSchema>;
type AddMemberOutput = z.output<typeof addMemberRequestSchema>;

interface AddMemberDialogProps {
  organizationId: string;
  /** Owners may add admins; admins add staff only (ADR-0012). */
  canAddAdmins: boolean;
  onAdded: (result: MemberResponse) => void;
}

const ROLE_OPTIONS = [
  { value: 'STAFF', label: 'Staff', hint: 'Manages bookings and customers.' },
  { value: 'ADMIN', label: 'Admin', hint: 'Also manages services, settings and staff.' },
] as const;

export function AddMemberDialog({ organizationId, canAddAdmins, onAdded }: AddMemberDialogProps) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const form = useForm<AddMemberInput, unknown, AddMemberOutput>({
    resolver: zodResolver(addMemberRequestSchema),
    defaultValues: { email: '', name: '', role: 'STAFF' },
  });
  const pending = form.formState.isSubmitting;
  const roles = ROLE_OPTIONS.filter((r) => r.value === 'STAFF' || canAddAdmins);

  function changeOpen(next: boolean) {
    if (pending) return;
    setOpen(next);
    if (!next) {
      form.reset();
      setError(null);
    }
  }

  async function onSubmit(values: AddMemberOutput) {
    setError(null);
    try {
      const res = await apiRequest(
        `/api/v1/organizations/${organizationId}/members`,
        'POST',
        values,
      );
      if (!res.ok) {
        setError(await apiErrorMessage(res));
        return;
      }
      onAdded((await res.json()) as MemberResponse);
      form.reset();
      setOpen(false);
    } catch {
      notify.networkError();
    }
  }

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger asChild>
        <Button type="button">Add member</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add member</DialogTitle>
          <DialogDescription>
            People with a Kumpas account are added right away. Anyone else gets an email invitation.
          </DialogDescription>
        </DialogHeader>
        <form
          id="add-member"
          method="post"
          noValidate
          onSubmit={(e) => void form.handleSubmit(onSubmit)(e)}
          aria-busy={pending}
          className="grid gap-4"
        >
          <FormField
            control={form.control}
            name="email"
            label="Email"
            type="email"
            autoComplete="off"
            inputMode="email"
            required
          />
          <FormField
            control={form.control}
            name="name"
            label="Name"
            autoComplete="off"
            maxLength={200}
            required
            hint="Used only if they do not have a Kumpas account yet."
          />
          {roles.length > 1 ? (
            <Controller
              control={form.control}
              name="role"
              render={({ field, fieldState }) => (
                <FieldSet data-invalid={fieldState.invalid}>
                  <FieldLegend variant="label">Role</FieldLegend>
                  <div className="grid gap-2">
                    {roles.map((role) => (
                      <label
                        key={role.value}
                        className="flex cursor-pointer items-start gap-3 rounded-md border p-3 text-sm has-checked:border-primary has-checked:bg-accent/40 has-focus-visible:ring-[3px] has-focus-visible:ring-ring/50"
                      >
                        <input
                          type="radio"
                          name={field.name}
                          value={role.value}
                          checked={field.value === role.value}
                          onChange={() => field.onChange(role.value)}
                          onBlur={field.onBlur}
                          className="mt-0.5 accent-primary"
                        />
                        <span className="grid gap-0.5">
                          <span className="font-medium">{role.label}</span>
                          <span className="text-muted-foreground">{role.hint}</span>
                        </span>
                      </label>
                    ))}
                  </div>
                  <FieldError errors={[fieldState.error]} />
                </FieldSet>
              )}
            />
          ) : (
            <Field>
              <FieldDescription>
                They join as staff: they manage bookings and customers.
              </FieldDescription>
            </Field>
          )}
          {error && <Notice tone="error">{error}</Notice>}
        </form>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => changeOpen(false)}
            disabled={pending}
          >
            Cancel
          </Button>
          <Button type="submit" form="add-member" disabled={pending}>
            {pending ? 'Please wait…' : 'Add member'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
