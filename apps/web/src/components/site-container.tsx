'use client';

import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { SITE_WIDTH } from '@/components/marketing/styles';
import { cn } from '@/lib/utils';

/** A business's public pages (/b/...), where the visitor is a guest, not a business owner. */
export function isGuestPage(pathname: string): boolean {
  return pathname.startsWith('/b/');
}

/** The header's or footer's inner row: as wide as the page under it. */
export function SiteContainer({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  const guest = isGuestPage(usePathname());
  return (
    <div className={cn(guest ? 'mx-auto w-full max-w-6xl px-4 sm:px-6' : SITE_WIDTH, className)}>
      {children}
    </div>
  );
}

/** Links for business owners, left out of the pages guests see. */
export function NotForGuests({ children }: { children: ReactNode }) {
  return isGuestPage(usePathname()) ? null : children;
}
