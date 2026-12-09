import type { Metadata } from 'next';
import { connection } from 'next/server';
import { Inter, Space_Grotesk } from 'next/font/google';
import type { ReactNode } from 'react';
import { ClientSetup } from '@/components/client-setup';
import { SiteFooter } from '@/components/site-footer';
import { SiteChrome } from '@/components/site-chrome';
import { SiteHeader } from '@/components/site-header';
import './globals.css';

// Self-hosted by Next.js at build time: browsers never contact Google (docs/design-system.md).
const inter = Inter({ subsets: ['latin'], variable: '--font-inter', display: 'swap' });
const spaceGrotesk = Space_Grotesk({
  subsets: ['latin'],
  variable: '--font-space-grotesk',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'Kumpas',
  description: 'Booking and business management for service businesses. Business in Motion.',
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Every page renders per request, so Next.js can put the Content Security Policy's nonce on
  // its scripts. A page prerendered at build time would have none and fail to run (review L3).
  await connection();
  return (
    <html lang="en" className={`${inter.variable} ${spaceGrotesk.variable}`}>
      <body className="flex min-h-dvh flex-col">
        <ClientSetup />
        {/* The signed-in app (/account, /o/...) has its own sidebar instead. */}
        <SiteChrome>
          <SiteHeader />
        </SiteChrome>
        <div className="flex flex-1 flex-col">{children}</div>
        <SiteChrome>
          <SiteFooter />
        </SiteChrome>
      </body>
    </html>
  );
}
