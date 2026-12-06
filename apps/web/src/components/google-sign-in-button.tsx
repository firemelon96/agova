'use client';

import { LoaderCircle } from 'lucide-react';
import { useState } from 'react';
import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import { GOOGLE_FAILED, postAuth } from '@/lib/auth-errors';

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

/** Starts Google sign-in (ADR-0011): the API returns Google's URL and the browser goes there. */
export function GoogleSignInButton() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function start() {
    setPending(true);
    setError(null);
    try {
      const res = await postAuth('sign-in/social', {
        provider: 'google',
        callbackURL: '/account',
        errorCallbackURL: '/sign-in',
      });
      const body: unknown = res.ok ? await res.json() : null;
      const url =
        typeof body === 'object' && body !== null && 'url' in body && typeof body.url === 'string'
          ? new URL(body.url)
          : null;
      if (url?.protocol !== 'https:') {
        setError(GOOGLE_FAILED);
        setPending(false);
        return;
      }
      // Keep the button disabled while the browser leaves for Google.
      window.location.assign(url.toString());
    } catch {
      setError(GOOGLE_FAILED);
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
        Continue with Google
      </Button>
      {error && <Notice tone="error">{error}</Notice>}
    </div>
  );
}
