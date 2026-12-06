'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { FormField } from '@/components/form-field';
import { Notice } from '@/components/notice';
import { SubmitButton } from '@/components/submit-button';
import { TextLink } from '@/components/text-link';
import { authErrorMessage, postAuth } from '@/lib/auth-errors';

export function SignInForm() {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const payload = {
      email: form.get('email'),
      password: form.get('password'),
      // Where the verification link returns an unverified user (ADR-0010).
      callbackURL: '/sign-in?verified=1',
    };

    setPending(true);
    setError(null);
    try {
      const res = await postAuth('sign-in/email', payload);
      if (!res.ok) {
        setError(await authErrorMessage(res));
        return;
      }
      router.push('/account');
      router.refresh();
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={(e) => void onSubmit(e)} aria-busy={pending} className="grid gap-4">
      <FormField name="email" label="Email" type="email" autoComplete="email" required />
      <FormField
        name="password"
        label="Password"
        type="password"
        autoComplete="current-password"
        minLength={8}
        required
        labelAction={
          <TextLink href="/forgot-password" className="text-xs">
            Forgot your password?
          </TextLink>
        }
      />
      {error && <Notice tone="error">{error}</Notice>}
      <SubmitButton pending={pending}>Sign in</SubmitButton>
    </form>
  );
}
