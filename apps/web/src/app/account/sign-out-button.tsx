'use client';

import { LogOut } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';

export function SignOutButton() {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function signOut() {
    setPending(true);
    setError(null);
    try {
      // Same-origin request; the browser sends the session cookie and Origin header.
      const res = await fetch('/api/auth/sign-out', { method: 'POST' });
      if (!res.ok) {
        setError('Sign-out failed. Please try again.');
        return;
      }
      router.push('/sign-in');
      router.refresh();
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="grid justify-items-start gap-3">
      <Button type="button" variant="outline" onClick={() => void signOut()} disabled={pending}>
        <LogOut aria-hidden="true" />
        {pending ? 'Signing out…' : 'Sign out'}
      </Button>
      {error && <Notice tone="error">{error}</Notice>}
    </div>
  );
}
