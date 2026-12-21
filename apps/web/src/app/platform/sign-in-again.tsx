'use client';

import { LockKeyhole } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import { PLATFORM_PATH } from '@/lib/platform';

/**
 * The Kumpas dashboard asks operators for a sign-in within the last 15 minutes (ADR-0019). This
 * signs them out and sends them to sign in again, then back here (`next=/platform`).
 */
export function SignInAgain() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function signInAgain() {
    setBusy(true);
    setFailed(false);
    try {
      // Same-origin request; the browser sends the session cookie and Origin header.
      const res = await fetch('/api/auth/sign-out', { method: 'POST' });
      if (res.ok) {
        router.push(`/sign-in?reauth=1&next=${encodeURIComponent(PLATFORM_PATH)}`);
        router.refresh();
        return;
      }
    } catch {
      // Falls through to the message below.
    }
    setBusy(false);
    setFailed(true);
  }

  return (
    <section
      aria-labelledby="sign-in-again"
      className="mx-auto mt-16 flex w-full max-w-md flex-col items-center gap-4 rounded-xl border bg-card p-8 text-center shadow-xs"
    >
      <span
        aria-hidden="true"
        className="grid size-11 place-items-center rounded-full bg-info-subtle text-info-text"
      >
        <LockKeyhole className="size-5" />
      </span>
      <h1 id="sign-in-again" className="text-xl font-semibold">
        Sign in again to continue
      </h1>
      <p className="text-sm text-muted-foreground">
        The Kumpas dashboard shows every business on Kumpas, so it asks for a sign-in within the
        last 15 minutes.
      </p>
      {failed && <Notice tone="error">Sign-out failed. Please try again.</Notice>}
      <Button size="lg" disabled={busy} onClick={() => void signInAgain()}>
        {busy ? 'Signing out…' : 'Sign in again'}
      </Button>
    </section>
  );
}
