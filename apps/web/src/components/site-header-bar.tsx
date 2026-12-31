'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { KumpasLogo } from '@/components/kumpas-logo';
import { marketingButton } from '@/components/marketing/styles';
import { useKumpasOrigin } from '@/components/own-domain';
import { useIsGuestPage, SiteContainer } from '@/components/site-container';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';

const SECTIONS = [
  { href: '/#how', label: 'How it works' },
  { href: '/#plans', label: 'Plans' },
  { href: '/#questions', label: 'Questions' },
];

const linkClass = cn(buttonVariants({ variant: 'ghost' }), 'h-11 px-3 text-base');

/**
 * The site's header (the improved Marketing board). It stays at the top of the marketing pages; on
 * phones it keeps to the logo and Sign in. Guests on a public booking page (/b/...) have no
 * account, so they get a plain bar with no links. `signedIn` comes from the session cookie.
 */
export function SiteHeaderBar({ signedIn }: { signedIn: boolean }) {
  const pathname = usePathname();
  const guest = useIsGuestPage();
  const kumpasOrigin = useKumpasOrigin();
  return (
    <header className={cn('border-b bg-card', !guest && 'sticky top-0 z-30')} data-site-chrome="">
      <SiteContainer
        className={cn('flex items-center', guest ? 'h-14' : 'h-[60px] gap-4 md:h-[72px]')}
      >
        <Link
          href={`${kumpasOrigin ?? ''}/`}
          aria-label="Kumpas home"
          className="flex min-h-11 items-center rounded-sm focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
        >
          <KumpasLogo
            title=""
            className={cn('w-auto text-brand dark:text-foreground', guest ? 'h-7' : 'h-8 md:h-9')}
          />
        </Link>
        {!guest && (
          <>
            <nav aria-label="Main" className="hidden items-center gap-1 lg:flex">
              {SECTIONS.map(({ href, label }) => (
                <Link key={href} href={href} className={linkClass}>
                  {label}
                </Link>
              ))}
            </nav>
            <div className="ml-auto flex items-center gap-2 max-md:-mr-3">
              {signedIn ? (
                <Link href="/start" className={cn(marketingButton, 'max-md:mr-3 max-md:h-11')}>
                  Open Kumpas
                </Link>
              ) : (
                <>
                  {pathname !== '/sign-in' && (
                    <Link href="/sign-in" className={linkClass}>
                      Sign in
                    </Link>
                  )}
                  {pathname !== '/request-access' && (
                    <Link href="/request-access" className={cn(marketingButton, 'max-md:hidden')}>
                      Request free access
                    </Link>
                  )}
                </>
              )}
            </div>
          </>
        )}
      </SiteContainer>
    </header>
  );
}
