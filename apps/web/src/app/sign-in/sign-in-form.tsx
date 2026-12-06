'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { authErrorMessage, postAuth } from '../../lib/auth-errors';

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
    <form onSubmit={(e) => void onSubmit(e)} aria-busy={pending}>
      <p>
        <label htmlFor="email">Email</label>
        <br />
        <input id="email" name="email" type="email" autoComplete="email" required />
      </p>
      <p>
        <label htmlFor="password">Password</label>
        <br />
        <input
          id="password"
          name="password"
          type="password"
          autoComplete="current-password"
          minLength={8}
          required
        />
      </p>
      {error && <p role="alert">{error}</p>}
      <p>
        <button type="submit" disabled={pending}>
          {pending ? 'Please wait…' : 'Sign in'}
        </button>
      </p>
    </form>
  );
}
