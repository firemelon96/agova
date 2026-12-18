'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { buttonVariants } from '@/components/ui/button';

/**
 * The header's links. Guests on a public booking page (/b/...) have no account, so none.
 * `signedIn` comes from the session cookie: Open Kumpas instead of Sign in and Request access
 * (the Landing board). `requestAccessHref` is the mailto link to CONTACT_EMAIL, or null.
 */
export function SiteNav({
  signedIn,
  requestAccessHref,
}: {
  signedIn: boolean;
  requestAccessHref: string | null;
}) {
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
        <>
          {pathname !== '/sign-in' && (
            <Link href="/sign-in" className={buttonVariants({ variant: 'ghost', size: 'sm' })}>
              Sign in
            </Link>
          )}
          {requestAccessHref && (
            <a
              href={requestAccessHref}
              className={buttonVariants({ size: 'sm', className: 'max-sm:hidden' })}
            >
              Request access
            </a>
          )}
        </>
      )}
    </nav>
  );
}
