'use client';

import {
  forgotPasswordFormSchema,
  type ForgotPasswordForm as ForgotValues,
} from '@agova/validation';
import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { FormField } from '@/components/form-field';
import { Notice } from '@/components/notice';
import { SubmitButton } from '@/components/submit-button';
import { authErrorMessage, postAuth } from '@/lib/auth-errors';

export function ForgotPasswordForm() {
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const form = useForm<ForgotValues>({
    resolver: zodResolver(forgotPasswordFormSchema),
    defaultValues: { email: '' },
  });
  const pending = form.formState.isSubmitting;

  async function onSubmit({ email }: ForgotValues) {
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
    <form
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
        autoComplete="email"
        required
      />
      {error && <Notice tone="error">{error}</Notice>}
      <SubmitButton pending={pending}>Send reset link</SubmitButton>
    </form>
  );
}
