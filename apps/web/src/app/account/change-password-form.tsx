'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { authErrorMessage, postAuth } from '../../lib/auth-errors';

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
    <form onSubmit={(e) => void onSubmit(e)} aria-busy={pending} aria-labelledby="change-password">
      <h2 id="change-password">Change password</h2>
      <p>
        <label htmlFor="currentPassword">Current password</label>
        <br />
        <input
          id="currentPassword"
          name="currentPassword"
          type="password"
          autoComplete="current-password"
          required
        />
      </p>
      <p>
        <label htmlFor="newPassword">New password</label>
        <br />
        <input
          id="newPassword"
          name="newPassword"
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
      <p>At least {MIN_LENGTH} characters. Changing it signs you out on your other devices.</p>
      {error && <p role="alert">{error}</p>}
      {changed && <p role="status">Password changed. Your other devices are signed out.</p>}
      <p>
        <button type="submit" disabled={pending}>
          {pending ? 'Please wait…' : 'Change password'}
        </button>
      </p>
    </form>
  );
}
