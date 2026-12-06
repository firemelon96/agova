'use client';

import { useState } from 'react';
import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { authErrorMessage, postAuth } from '@/lib/auth-errors';

/**
 * For users who signed in only with Google (ADR-0011): emails a link to set a password, through
 * the same reset flow as "Forgot your password?" (ADR-0010).
 */
export function AddPasswordCard({ email }: { email: string }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  async function send() {
    setPending(true);
    setError(null);
    try {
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

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>Add a password</h2>
        </CardTitle>
        <CardDescription>
          A password lets you sign in if you lose access to your Google account. We will email you a
          link to set one. Setting it signs you out on every device.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        {sent ? (
          <Notice tone="success">
            We sent a link to {email}. It expires in 1 hour and works only once.
          </Notice>
        ) : (
          <div>
            <Button type="button" onClick={() => void send()} disabled={pending}>
              {pending ? 'Please wait…' : 'Email me a link'}
            </Button>
          </div>
        )}
        {error && <Notice tone="error">{error}</Notice>}
      </CardContent>
    </Card>
  );
}
