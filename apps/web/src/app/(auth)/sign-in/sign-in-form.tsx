'use client';

import { signInFormSchema, type SignInForm as SignInValues } from '@agova/validation';
import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { FormField } from '@/components/form-field';
import { Notice } from '@/components/notice';
import { SubmitButton } from '@/components/submit-button';
import { TextLink } from '@/components/text-link';
import { authErrorMessage, postAuth } from '@/lib/auth-errors';

/** `next`: where to go once signed in, from afterSignIn (only known pages). */
export function SignInForm({ next = '/start' }: { next?: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const form = useForm<SignInValues>({
    resolver: zodResolver(signInFormSchema),
    defaultValues: { email: '', password: '' },
  });
  const pending = form.formState.isSubmitting;

  async function onSubmit(values: SignInValues) {
    setError(null);
    try {
      const res = await postAuth('sign-in/email', {
        ...values,
        // Where the verification link returns an unverified user (ADR-0010).
        callbackURL: '/sign-in?verified=1',
      });
      if (!res.ok) {
        setError(await authErrorMessage(res));
        return;
      }
      router.push(next);
      router.refresh();
    } catch {
      setError('Network error. Please try again.');
    }
  }

  return (
    // method="post": a submit before the page is interactive must not put the password in the URL.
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
      <FormField
        control={form.control}
        name="password"
        label="Password"
        type="password"
        autoComplete="current-password"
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
