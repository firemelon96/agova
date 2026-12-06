'use client';

import { useState, type FormEvent } from 'react';
import { FormField } from '@/components/form-field';
import { Notice } from '@/components/notice';
import { SubmitButton } from '@/components/submit-button';
import { authErrorMessage, postAuth } from '@/lib/auth-errors';

export function ForgotPasswordForm() {
  const [pending, setPending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = new FormData(event.currentTarget).get('email');
    setPending(true);
    setError(null);
    try {
      // The emailed link returns the user to /reset-password (ADR-0010).
      const res = await postAuth('request-password-reset', {
        email,
        redirectTo: '/reset-password',
      });
      if (!res.ok) {
        setError(await authErrorMessage(res));
        return;
      }
      setSent(true);
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setPending(false);
    }
  }

  if (sent) {
    // The same message whether or not the account exists, so the page reveals nothing.
    return (
      <Notice tone="success">
        If an account exists for that email, we sent a link to reset the password. It expires in 1
        hour. Check your spam folder if it does not arrive.
      </Notice>
    );
  }

  return (
    <form onSubmit={(e) => void onSubmit(e)} aria-busy={pending} className="grid gap-4">
      <FormField name="email" label="Email" type="email" autoComplete="email" required />
      {error && <Notice tone="error">{error}</Notice>}
      <SubmitButton pending={pending}>Send reset link</SubmitButton>
    </form>
  );
}
