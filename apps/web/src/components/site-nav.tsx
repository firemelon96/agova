'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { buttonVariants } from '@/components/ui/button';

/** The header's links. Guests on a public booking page (/b/...) have no account, so none. */
export function SiteNav() {
  const pathname = usePathname();
  if (pathname.startsWith('/b/')) return null;
  return (
    <nav aria-label="Main">
      <Link href="/account" className={buttonVariants({ variant: 'ghost', size: 'sm' })}>
        Account
      </Link>
    </nav>
  );
}
