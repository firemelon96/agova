import Link from 'next/link';
import { SiteNav } from '@/components/site-nav';
import { Wordmark } from '@/components/wordmark';

export function SiteHeader() {
  return (
    <header className="border-b bg-card">
      <div className="mx-auto flex h-14 w-full max-w-6xl items-center justify-between px-4 sm:px-6">
        <Link
          href="/"
          aria-label="AGOVA home"
          className="rounded-sm focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
        >
          <Wordmark />
        </Link>
        <SiteNav />
      </div>
    </header>
  );
}
