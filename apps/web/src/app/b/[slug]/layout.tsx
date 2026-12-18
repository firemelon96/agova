import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { businessIcons } from '@/lib/business-icon';
import { loadWebsite } from './data';

/** Every page of a business: its published website's logo is the tab's icon, else Kumpas's. */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const icons = businessIcons((await loadWebsite(slug))?.images.logo);
  return icons ? { icons } : {};
}

export default function BusinessLayout({ children }: { children: ReactNode }) {
  return children;
}
