'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { buttonVariants } from '@/components/ui/button';

/**
 * The header's links. Guests on a public booking page (/b/...) have no account, so none.
 * `signedIn` comes from the session cookie: Open AGOVA instead of Sign in.
 */
export function SiteNav({ signedIn }: { signedIn: boolean }) {
  const pathname = usePathname();
  if (pathname.startsWith('/b/')) return null;
  return (
    <nav aria-label="Main" className="flex items-center gap-1">
      <Link
        href="/pricing"
        aria-current={pathname === '/pricing' ? 'page' : undefined}
        className={buttonVariants({ variant: 'ghost', size: 'sm' })}
      >
        Pricing
      </Link>
      {signedIn ? (
        <Link href="/start" className={buttonVariants({ size: 'sm' })}>
          Open Kumpas
        </Link>
      ) : (
        pathname !== '/sign-in' && (
          <Link href="/sign-in" className={buttonVariants({ variant: 'ghost', size: 'sm' })}>
            Sign in
          </Link>
        )
      )}
    </nav>
  );
}
