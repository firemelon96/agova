import Link from 'next/link';
import type { ReactNode } from 'react';
import { KumpasLogo } from '@/components/kumpas-logo';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

export const metadata = { title: 'Kumpas dashboard · Kumpas' };

/**
 * The Kumpas dashboard's frame (ADR-0019; canvas board "Kumpas dashboard (proposal)"). It sits
 * outside any business, so it has no business sidebar: a top bar with the way back to the app.
 */
export default function PlatformLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-svh flex-col bg-background">
      <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-b bg-card px-4 sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <Link href="/start" aria-label="Kumpas, my businesses">
            <KumpasLogo className="h-7 w-auto text-foreground" title="" />
          </Link>
          <Badge variant="outline" className="hidden sm:inline-flex">
            Platform
          </Badge>
        </div>
        <nav aria-label="Kumpas dashboard" className="flex shrink-0 items-center gap-1">
          <Button asChild variant="ghost" size="sm">
            <Link href="/start">My businesses</Link>
          </Button>
          <Button asChild variant="ghost" size="sm">
            <Link href="/account">Account</Link>
          </Button>
        </nav>
      </header>
      {children}
    </div>
  );
}
