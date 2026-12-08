import { headers } from 'next/headers';
import Link from 'next/link';
import { buttonVariants } from '@/components/ui/button';
import { hasSessionCookie } from '@/lib/session-refresh';

export default async function HomePage() {
  const signedIn = hasSessionCookie((await headers()).get('cookie'));
  return (
    <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col justify-center px-4 py-16 sm:px-6 sm:py-24">
      <p className="text-sm font-medium text-primary">Under construction</p>
      <h1 className="mt-3 max-w-3xl font-display text-4xl font-bold tracking-tight sm:text-5xl lg:text-hero">
        Business in Motion.
      </h1>
      <p className="mt-6 max-w-xl text-base text-muted-foreground sm:text-lg">
        AGOVA helps service businesses manage bookings, availability, customers, and payments in one
        place.
      </p>
      <div className="mt-8 flex flex-wrap gap-3">
        {signedIn ? (
          <Link href="/start" className={buttonVariants({ size: 'lg' })}>
            Open AGOVA
          </Link>
        ) : (
          <Link href="/sign-in" className={buttonVariants({ size: 'lg' })}>
            Sign in
          </Link>
        )}
      </div>
    </main>
  );
}
