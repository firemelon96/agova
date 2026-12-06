'use client';

import {
  changePasswordFormSchema,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  type ChangePasswordForm as ChangeValues,
} from '@agova/validation';
import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { FormField } from '@/components/form-field';
import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { authErrorMessage, postAuth } from '@/lib/auth-errors';

export function ChangePasswordForm() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [changed, setChanged] = useState(false);
  const form = useForm<ChangeValues>({
    resolver: zodResolver(changePasswordFormSchema),
    defaultValues: { currentPassword: '', newPassword: '', confirm: '' },
  });
  const pending = form.formState.isSubmitting;

  async function onSubmit({ currentPassword, newPassword }: ChangeValues) {
    setError(null);
    setChanged(false);
    try {
      // Better Auth issues a new session cookie for this device and ends all others.
      const res = await postAuth('change-password', {
        currentPassword,
        newPassword,
        revokeOtherSessions: true,
      });
      if (!res.ok) {
        setError(await authErrorMessage(res));
        return;
      }
      form.reset();
      setChanged(true);
      router.refresh();
    } catch {
      setError('Network error. Please try again.');
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2 id="change-password">Change password</h2>
        </CardTitle>
        <CardDescription>Changing it signs you out on your other devices.</CardDescription>
      </CardHeader>
      <CardContent>
        <form
          method="post"
          noValidate
          onSubmit={(e) => void form.handleSubmit(onSubmit)(e)}
          aria-busy={pending}
          aria-labelledby="change-password"
          className="grid gap-4 sm:max-w-sm"
        >
          <FormField
            control={form.control}
            name="currentPassword"
            label="Current password"
            type="password"
            autoComplete="current-password"
            required
          />
          <FormField
            control={form.control}
            name="newPassword"
            label="New password"
            type="password"
            autoComplete="new-password"
            maxLength={PASSWORD_MAX_LENGTH}
            required
            hint={`At least ${PASSWORD_MIN_LENGTH} characters.`}
          />
          <FormField
            control={form.control}
            name="confirm"
            label="Confirm new password"
            type="password"
            autoComplete="new-password"
            maxLength={PASSWORD_MAX_LENGTH}
            required
          />
          {error && <Notice tone="error">{error}</Notice>}
          {changed && (
            <Notice tone="success">Password changed. Your other devices are signed out.</Notice>
          )}
          <div>
            <Button type="submit" disabled={pending}>
              {pending ? 'Please wait…' : 'Change password'}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
