'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { GoogleConnectButton } from '@/components/google-button';
import { Notice } from '@/components/notice';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { authErrorMessage, postAuth } from '@/lib/auth-errors';

interface ConnectedAccountsProps {
  /** The Better Auth account id of the user's Google account, if connected. */
  googleAccountId: string | null;
  /** Whether the user can also sign in with a password. */
  hasPassword: boolean;
  /** A message from the return trip after connecting, already mapped to plain text. */
  notice: { tone: 'success' | 'error'; text: string } | null;
}

/**
 * Connect or disconnect Google (ADR-0011). The API decides: it refuses a different email, a
 * Google account linked to someone else, and removing the last sign-in method.
 */
export function ConnectedAccounts({
  googleAccountId,
  hasPassword,
  notice,
}: ConnectedAccountsProps) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [disconnected, setDisconnected] = useState(false);

  async function disconnect(accountId: string) {
    setPending(true);
    setError(null);
    try {
      const res = await postAuth('unlink-account', { accountId });
      if (!res.ok) {
        setError(await authErrorMessage(res));
        return;
      }
      setDisconnected(true);
      router.replace('/account');
      router.refresh();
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
          <h2>Connected accounts</h2>
        </CardTitle>
        <CardDescription>
          Sign in with Google instead of a password. Only a Google account with your Kumpas email
          can be connected.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        {notice && !disconnected && <Notice tone={notice.tone}>{notice.text}</Notice>}
        {disconnected && (
          <Notice tone="success">Google is disconnected. Your other devices are signed out.</Notice>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm font-medium">
            Google
            {googleAccountId ? (
              <Badge variant="success">Connected</Badge>
            ) : (
              <Badge variant="secondary">Not connected</Badge>
            )}
          </div>
          {googleAccountId ? (
            hasPassword && (
              <Button
                type="button"
                variant="outline"
                onClick={() => void disconnect(googleAccountId)}
                disabled={pending}
              >
                {pending ? 'Please wait…' : 'Disconnect'}
              </Button>
            )
          ) : (
            <div className="w-full sm:w-auto">
              <GoogleConnectButton />
            </div>
          )}
        </div>
        {googleAccountId && !hasPassword && (
          <p className="text-sm text-muted-foreground">
            Google is your only way to sign in. Add a password below before you can disconnect it.
          </p>
        )}
        {error && <Notice tone="error">{error}</Notice>}
      </CardContent>
    </Card>
  );
}
