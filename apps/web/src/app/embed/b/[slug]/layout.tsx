import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { EmbedKeys } from '@/components/embed-bridge';
import { Notice } from '@/components/notice';
import { loadCatalog } from '@/app/b/[slug]/data';

// The widget's pages are a copy of the hosted ones: search engines index the hosted pages only.
export const metadata: Metadata = { robots: { index: false, follow: false } };

/**
 * The booking widget's pages (ADR-0006), framed by a business's own site through embed.js. The
 * same booking screens as the hosted page, without its links to the rest of the business's page:
 * the business's site closes the widget instead.
 */
export default async function EmbedBookingLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const catalog = await loadCatalog(slug);
  if (catalog.state === 'not-found') notFound();
  return (
    <main className="mx-auto grid w-full max-w-2xl content-start gap-5 px-4 py-5 sm:px-6">
      <EmbedKeys />
      {catalog.state === 'ok' ? (
        <>
          <p className="border-b pb-3 text-sm font-medium break-words text-muted-foreground">
            {catalog.organization.name}
          </p>
          {children}
        </>
      ) : (
        <Notice tone="error">
          Booking is not available right now. Please try again shortly.
        </Notice>
      )}
    </main>
  );
}
