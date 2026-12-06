'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { authErrorMessage, INVALID_LINK, postAuth } from '../../lib/auth-errors';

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
    <form onSubmit={(e) => void onSubmit(e)} aria-busy={pending}>
      <p>
        <label htmlFor="password">New password</label>
        <br />
        <input
          id="password"
          name="password"
          type="password"
          autoComplete="new-password"
          minLength={MIN_LENGTH}
          maxLength={128}
          required
        />
      </p>
      <p>
        <label htmlFor="confirm">Confirm new password</label>
        <br />
        <input
          id="confirm"
          name="confirm"
          type="password"
          autoComplete="new-password"
          minLength={MIN_LENGTH}
          maxLength={128}
          required
        />
      </p>
      <p>
        At least {MIN_LENGTH} characters.{' '}
        {isInvite ? '' : 'Saving it signs you out on every device.'}
      </p>
      {error && (
        <p role="alert">
          {error}{' '}
          {error === INVALID_LINK && <Link href="/forgot-password">Request a new link</Link>}
        </p>
      )}
      <p>
        <button type="submit" disabled={pending}>
          {pending ? 'Please wait…' : isInvite ? 'Set password' : 'Save new password'}
        </button>
      </p>
    </form>
  );
}
