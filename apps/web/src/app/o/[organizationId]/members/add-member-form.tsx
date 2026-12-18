'use client';

import { addMemberRequestSchema, type MemberResponse } from '@agova/validation';
import { zodResolver } from '@hookform/resolvers/zod';
import { useId, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import type { z } from 'zod';
import { FormField } from '@/components/form-field';
import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { notify } from '@/lib/notify';
import { apiErrorMessage, apiRequest } from '@/lib/api-client';

type AddMemberInput = z.input<typeof addMemberRequestSchema>;
type AddMemberOutput = z.output<typeof addMemberRequestSchema>;

interface AddMemberFormProps {
  organizationId: string;
  /** Owners may add admins; admins add staff only (ADR-0012). */
  canAddAdmins: boolean;
  onAdded: (result: MemberResponse) => void;
}

const ROLE_OPTIONS = [
  { value: 'STAFF', label: 'Staff', hint: 'Manages bookings and customers.' },
  { value: 'ADMIN', label: 'Admin', hint: 'Also manages services, settings and staff.' },
] as const;

/** The "Add member" card under the member list (Current app board "Members"). */
export function AddMemberForm({ organizationId, canAddAdmins, onAdded }: AddMemberFormProps) {
  const [error, setError] = useState<string | null>(null);
  const form = useForm<AddMemberInput, unknown, AddMemberOutput>({
    resolver: zodResolver(addMemberRequestSchema),
    defaultValues: { email: '', name: '', role: 'STAFF' },
  });
  const pending = form.formState.isSubmitting;
  const roles = ROLE_OPTIONS.filter((r) => r.value === 'STAFF' || canAddAdmins);
  const roleId = useId();
  const headingId = useId();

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
    } catch {
      notify.networkError();
    }
  }

  return (
    <form
      method="post"
      noValidate
      onSubmit={(e) => void form.handleSubmit(onSubmit)(e)}
      aria-busy={pending}
      aria-labelledby={headingId}
      className="grid max-w-[760px] gap-4 rounded-xl border bg-card p-6"
      data-testid="add-member"
    >
      <div className="grid gap-1">
        <h2 id={headingId} className="font-semibold">
          Add member
        </h2>
        <p className="text-sm text-muted-foreground">
          People with a Kumpas account are added right away. Anyone else gets an email invitation.
        </p>
      </div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,180px),1fr))] items-start gap-4">
        <FormField
          control={form.control}
          name="name"
          label="Name"
          autoComplete="off"
          maxLength={200}
          required
          hint="Used only if they have no Kumpas account yet."
        />
        <FormField
          control={form.control}
          name="email"
          label="Email"
          type="email"
          autoComplete="off"
          inputMode="email"
          required
        />
        <Controller
          control={form.control}
          name="role"
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid} className="gap-2">
              <FieldLabel htmlFor={roleId}>Role</FieldLabel>
              <Select
                value={field.value}
                onValueChange={field.onChange}
                disabled={roles.length < 2}
              >
                <SelectTrigger id={roleId} className="w-full" onBlur={field.onBlur}>
                  <SelectValue>
                    {ROLE_OPTIONS.find((r) => r.value === field.value)?.label}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {roles.map((role) => (
                    <SelectItem key={role.value} value={role.value}>
                      {role.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <FieldDescription className="text-xs">
                {roles.length < 2
                  ? 'Admins add staff; the owner adds admins.'
                  : ROLE_OPTIONS.find((r) => r.value === field.value)?.hint}
              </FieldDescription>
              <FieldError errors={[fieldState.error]} />
            </Field>
          )}
        />
      </div>
      {error && <Notice tone="error">{error}</Notice>}
      <div>
        <Button type="submit" disabled={pending}>
          {pending ? 'Adding…' : 'Add member'}
        </Button>
      </div>
    </form>
  );
}
