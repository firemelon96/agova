'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { FormField } from '@/components/form-field';
import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { authErrorMessage, postAuth } from '@/lib/auth-errors';

const MIN_LENGTH = 8;

export function ChangePasswordForm() {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [changed, setChanged] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const newPassword = form.get('newPassword');
    if (newPassword !== form.get('confirm')) {
      setError('The new passwords do not match.');
      return;
    }

    setPending(true);
    setError(null);
    setChanged(false);
    try {
      // Better Auth issues a new session cookie for this device and ends all others.
      const res = await postAuth('change-password', {
        currentPassword: form.get('currentPassword'),
        newPassword,
        revokeOtherSessions: true,
      });
      if (!res.ok) {
        setError(await authErrorMessage(res));
        return;
      }
      formElement.reset();
      setChanged(true);
      router.refresh();
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setPending(false);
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
          onSubmit={(e) => void onSubmit(e)}
          aria-busy={pending}
          aria-labelledby="change-password"
          className="grid gap-4 sm:max-w-sm"
        >
          <FormField
            name="currentPassword"
            label="Current password"
            type="password"
            autoComplete="current-password"
            required
          />
          <FormField
            name="newPassword"
            label="New password"
            type="password"
            autoComplete="new-password"
            minLength={MIN_LENGTH}
            maxLength={128}
            required
            hint={`At least ${MIN_LENGTH} characters.`}
          />
          <FormField
            name="confirm"
            label="Confirm new password"
            type="password"
            autoComplete="new-password"
            minLength={MIN_LENGTH}
            maxLength={128}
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
