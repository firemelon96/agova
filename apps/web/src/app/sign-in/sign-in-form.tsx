'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';

type Mode = 'sign-in' | 'sign-up';

/** Reads Better Auth's error message without trusting the response shape. */
async function errorMessage(res: Response): Promise<string> {
  try {
    const body: unknown = await res.json();
    if (typeof body === 'object' && body !== null && 'message' in body) {
      const { message } = body;
      if (typeof message === 'string' && message.length > 0) return message;
    }
  } catch {
    // Fall through to the generic message.
  }
  return 'Something went wrong. Please try again.';
}

export function SignInForm() {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>('sign-in');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const payload =
      mode === 'sign-up'
        ? { name: form.get('name'), email: form.get('email'), password: form.get('password') }
        : { email: form.get('email'), password: form.get('password') };

    setPending(true);
    setError(null);
    try {
      // Same-origin: proxied to the API by src/proxy.ts (ADR-0009).
      const res = await fetch(`/api/auth/${mode}/email`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        setError(await errorMessage(res));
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
      {mode === 'sign-up' && (
        <p>
          <label htmlFor="name">Name</label>
          <br />
          <input id="name" name="name" autoComplete="name" required />
        </p>
      )}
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
          autoComplete={mode === 'sign-up' ? 'new-password' : 'current-password'}
          minLength={8}
          required
        />
      </p>
      {error && <p role="alert">{error}</p>}
      <p>
        <button type="submit" disabled={pending}>
          {pending ? 'Please wait…' : mode === 'sign-up' ? 'Create account' : 'Sign in'}
        </button>
      </p>
      <p>
        <button
          type="button"
          onClick={() => {
            setMode(mode === 'sign-in' ? 'sign-up' : 'sign-in');
            setError(null);
          }}
        >
          {mode === 'sign-in' ? 'Need an account? Sign up' : 'Have an account? Sign in'}
        </button>
      </p>
    </form>
  );
}
