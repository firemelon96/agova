import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { DesignSystemPreview } from './design-system-preview';

export const metadata: Metadata = {
  title: 'Design system · Kumpas',
  robots: { index: false, follow: false },
};

/** Development-only showcase of the AGOVA design system (docs/design-system.md). */
export default function DesignSystemPage() {
  if (process.env.NODE_ENV === 'production') {
    notFound();
  }
  return <DesignSystemPreview />;
}
