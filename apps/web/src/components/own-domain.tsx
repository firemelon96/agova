'use client';

import { createContext, useContext, type ReactNode } from 'react';

const KumpasOrigin = createContext<string | null>(null);

/**
 * Tells client components that the page is on a business's own domain (ADR-0017 decision 8),
 * where the path no longer says so. Set once, by the root layout.
 */
export function OwnDomainProvider({
  kumpasOrigin,
  children,
}: {
  kumpasOrigin: string | null;
  children: ReactNode;
}) {
  return <KumpasOrigin value={kumpasOrigin}>{children}</KumpasOrigin>;
}

/** Kumpas's own address on a business's domain, for links to Kumpas's pages; null on Kumpas's. */
export function useKumpasOrigin(): string | null {
  return useContext(KumpasOrigin);
}
