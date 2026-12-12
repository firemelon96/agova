'use client';

import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { isEmbedPage } from '../lib/content-security-policy';

/** Whether a path is in the signed-in app, which has its own sidebar instead of the site header. */
export function isAppPath(pathname: string): boolean {
  return (
    pathname === '/account' ||
    pathname.startsWith('/account/') ||
    pathname === '/o' ||
    pathname.startsWith('/o/')
  );
}

/**
 * The site header or footer, on every page outside the signed-in app and the booking widget,
 * which shows on a business's own site (ADR-0006).
 */
export function SiteChrome({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  return isAppPath(pathname) || isEmbedPage(pathname) ? null : children;
}
