import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { Notice } from '@/components/notice';
import { loadCatalog } from './data';

/**
 * A business's public booking page (ADR-0004 slice 2): its name, and the page below it. Used by
 * the trip list and every page under it; a published website draws its own (ADR-0017).
 */
export async function PublicShell({ slug, children }: { slug: string; children: ReactNode }) {
  const catalog = await loadCatalog(slug);
  if (catalog.state === 'not-found') notFound();
  return (
    <main className="mx-auto grid w-full max-w-3xl content-start gap-6 px-4 py-8 sm:px-6">
      {catalog.state === 'ok' ? (
        <>
          <header className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2 border-b pb-4">
            <div className="grid min-w-0 gap-1">
              <Link
                href={`/b/${slug}`}
                className="font-heading text-2xl font-semibold tracking-tight break-words hover:underline"
              >
                {catalog.organization.name}
              </Link>
              {catalog.organization.profile.slogan && (
                <p className="text-sm break-words text-muted-foreground" data-testid="slogan">
                  {catalog.organization.profile.slogan}
                </p>
              )}
            </div>
            <Link
              href={`/b/${slug}/find`}
              className="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
            >
              Find my booking
            </Link>
          </header>
          {children}
        </>
      ) : (
        <Notice tone="error">
          This booking page is not available right now. Please try again shortly.
        </Notice>
      )}
    </main>
  );
}
