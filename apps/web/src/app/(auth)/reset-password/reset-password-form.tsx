'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { FormField } from '@/components/form-field';
import { Notice } from '@/components/notice';
import { SubmitButton } from '@/components/submit-button';
import { TextLink } from '@/components/text-link';
import { authErrorMessage, INVALID_LINK, postAuth } from '@/lib/auth-errors';

const MIN_LENGTH = 8;

export function ResetPasswordForm({ token, isInvite }: { token: string; isInvite: boolean }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Keep the single-use token out of browser history once the page has it.
  useEffect(() => {
    window.history.replaceState(null, '', '/reset-password');
  }, []);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const newPassword = form.get('password');
    if (newPassword !== form.get('confirm')) {
      setError('The passwords do not match.');
      return;
    }

    setPending(true);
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
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={(e) => void onSubmit(e)} aria-busy={pending} className="grid gap-4">
      <FormField
        name="password"
        label="New password"
        type="password"
        autoComplete="new-password"
        minLength={MIN_LENGTH}
        maxLength={128}
        required
        hint={
          <>
            At least {MIN_LENGTH} characters.{' '}
            {isInvite ? '' : 'Saving it signs you out on every device.'}
          </>
        }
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
