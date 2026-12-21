'use client';

import { LoaderCircle } from 'lucide-react';
import { useState } from 'react';
import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import {
  authErrorMessage,
  GOOGLE_CONNECT_FAILED,
  GOOGLE_FAILED,
  postAuth,
} from '@/lib/auth-errors';
import { googleSignInReturn } from '@/lib/platform';

/** Google's "G" mark, as its sign-in branding guidelines require. */
function GoogleMark() {
  return (
    <svg aria-hidden="true" viewBox="0 0 48 48" className="size-4">
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  );
}

interface GoogleRedirectButtonProps {
  path: 'sign-in/social' | 'link-social';
  body: Record<string, string>;
  label: string;
  failedMessage: string;
}

/** Asks the API for Google's URL and sends the browser there (ADR-0011). */
function GoogleRedirectButton({ path, body, label, failedMessage }: GoogleRedirectButtonProps) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function start() {
    setPending(true);
    setError(null);
    try {
      const res = await postAuth(path, { provider: 'google', ...body });
      const json: unknown = res.ok ? await res.json() : null;
      const url =
        typeof json === 'object' && json !== null && 'url' in json && typeof json.url === 'string'
          ? new URL(json.url)
          : null;
      if (url?.protocol !== 'https:') {
        setError(res.ok ? failedMessage : await authErrorMessage(res));
        setPending(false);
        return;
      }
      // Keep the button disabled while the browser leaves for Google.
      window.location.assign(url.toString());
    } catch {
      setError(failedMessage);
      setPending(false);
    }
  }

  return (
    <div className="grid gap-3">
      <Button
        type="button"
        variant="outline"
        className="w-full"
        onClick={() => void start()}
        disabled={pending}
      >
        {pending ? <LoaderCircle aria-hidden="true" className="animate-spin" /> : <GoogleMark />}
        {label}
      </Button>
      {error && <Notice tone="error">{error}</Notice>}
    </div>
  );
}

/**
 * Signs in an existing user, or accepts an invitation, with Google. `next`: where to go once
 * signed in, from afterSignIn (only known pages).
 */
export function GoogleSignInButton({ next = '/start' }: { next?: string }) {
  return (
    <GoogleRedirectButton
      path="sign-in/social"
      body={googleSignInReturn(next)}
      label="Continue with Google"
      failedMessage={GOOGLE_FAILED}
    />
  );
}

/** Connects Google to the signed-in user (same email only). */
export function GoogleConnectButton() {
  return (
    <GoogleRedirectButton
      path="link-social"
      body={{ callbackURL: '/account?connected=google', errorCallbackURL: '/account' }}
      label="Connect Google"
      failedMessage={GOOGLE_CONNECT_FAILED}
    />
  );
}
