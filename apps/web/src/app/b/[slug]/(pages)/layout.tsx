import type { ReactNode } from 'react';
import { PublicShell } from '../public-shell';

/** Trip, booking and "find my booking" pages: always the booking page's look (ADR-0017). */
export default async function PublicPagesLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  return <PublicShell slug={slug}>{children}</PublicShell>;
}
