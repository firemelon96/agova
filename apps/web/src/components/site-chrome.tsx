'use client';

import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';

/** Whether a path is in the signed-in app, which has its own sidebar instead of the site header. */
export function isAppPath(pathname: string): boolean {
  return (
    pathname === '/account' ||
    pathname.startsWith('/account/') ||
    pathname === '/o' ||
    pathname.startsWith('/o/')
  );
}

/** The site header or footer, on every page outside the signed-in app. */
export function SiteChrome({ children }: { children: ReactNode }) {
  return isAppPath(usePathname()) ? null : children;
}
