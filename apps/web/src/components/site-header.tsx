import { headers } from 'next/headers';
import Link from 'next/link';
import { SiteNav } from '@/components/site-nav';
import { Wordmark } from '@/components/wordmark';
import { hasSessionCookie } from '@/lib/session-refresh';

export async function SiteHeader() {
  // Only picks the button: /start checks the session and sends an ended one to sign in.
  const signedIn = hasSessionCookie((await headers()).get('cookie'));
  return (
    <header className="border-b bg-card" data-site-chrome="">
      <div className="mx-auto flex h-14 w-full max-w-6xl items-center justify-between px-4 sm:px-6">
        <Link
          href="/"
          aria-label="Kumpas home"
          className="rounded-sm focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
        >
          <Wordmark />
        </Link>
        <SiteNav signedIn={signedIn} />
      </div>
    </header>
  );
}
