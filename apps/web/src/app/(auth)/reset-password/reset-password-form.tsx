'use client';

import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  resetPasswordFormSchema,
  type ResetPasswordForm as ResetValues,
} from '@agova/validation';
import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { FormField } from '@/components/form-field';
import { Notice } from '@/components/notice';
import { SubmitButton } from '@/components/submit-button';
import { TextLink } from '@/components/text-link';
import { authErrorMessage, INVALID_LINK, postAuth } from '@/lib/auth-errors';

export function ResetPasswordForm({ token, isInvite }: { token: string; isInvite: boolean }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const form = useForm<ResetValues>({
    resolver: zodResolver(resetPasswordFormSchema),
    defaultValues: { newPassword: '', confirm: '' },
  });
  const pending = form.formState.isSubmitting;

  // Keep the single-use token out of browser history once the page has it.
  useEffect(() => {
    window.history.replaceState(null, '', '/reset-password');
  }, []);

  async function onSubmit({ newPassword }: ResetValues) {
    setError(null);
    try {
      const res = await postAuth('reset-password', { token, newPassword });
      if (!res.ok) {
        setError(await authErrorMessage(res));
        return;
      }
      router.push(isInvite ? '/sign-in?invite=accepted' : '/sign-in?reset=success');
    } catch {
      setError('Network error. Please try again.');
    }
  }

  return (
    <form
      method="post"
      noValidate
      onSubmit={(e) => void form.handleSubmit(onSubmit)(e)}
      aria-busy={pending}
      className="grid gap-4"
    >
      <FormField
        control={form.control}
        name="newPassword"
        label="New password"
        type="password"
        autoComplete="new-password"
        maxLength={PASSWORD_MAX_LENGTH}
        required
        hint={
          <>
            At least {PASSWORD_MIN_LENGTH} characters.{' '}
            {isInvite ? '' : 'Saving it signs you out on every device.'}
          </>
        }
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
      {error && (
        <Notice tone="error">
          {error}{' '}
          {error === INVALID_LINK && (
            <TextLink href="/forgot-password">Request a new link</TextLink>
          )}
        </Notice>
      )}
      <SubmitButton pending={pending}>
        {isInvite ? 'Set password' : 'Save new password'}
      </SubmitButton>
    </form>
  );
}
