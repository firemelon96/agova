import type { Metadata } from 'next';
import { cookies, headers } from 'next/headers';
import { connection } from 'next/server';
import { Inter, Space_Grotesk } from 'next/font/google';
import type { ReactNode } from 'react';
import { ClientSetup } from '@/components/client-setup';
import { OwnDomainProvider } from '@/components/own-domain';
import { SiteFooter } from '@/components/site-footer';
import { SiteChrome } from '@/components/site-chrome';
import { SiteHeader } from '@/components/site-header';
import { ThemeProvider } from '@/components/theme-provider';
import { kumpasOriginOffSite } from '@/lib/own-domain';
import { parseThemeChoice, THEME_COOKIE, THEME_SCRIPT } from '@/lib/theme';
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
  const choice = parseThemeChoice((await cookies()).get(THEME_COOKIE)?.value);
  // The policy's nonce lets the theme script run before the page paints (no light flash).
  const nonce = /'nonce-([^']+)'/.exec((await headers()).get('content-security-policy') ?? '')?.[1];
  const kumpasOrigin = await kumpasOriginOffSite();
  return (
    // The head script sets the theme class before React hydrates, so <html> may differ.
    <html
      lang="en"
      // Next.js then opens a new page at its place at once, even where scrolling is smooth.
      data-scroll-behavior="smooth"
      className={`${inter.variable} ${spaceGrotesk.variable}`}
      suppressHydrationWarning
    >
      <head>
        {/* A business's own domain is always light, as the page already is without this. */}
        {kumpasOrigin === null && (
          <script nonce={nonce} dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
        )}
      </head>
      <body className="flex min-h-dvh flex-col">
        <OwnDomainProvider kumpasOrigin={kumpasOrigin}>
          <ThemeProvider initialChoice={choice} lightOnly={kumpasOrigin !== null}>
            <ClientSetup />
            {/* The signed-in app (/account, /o/...) has its own sidebar instead. */}
            <SiteChrome>
              <SiteHeader />
            </SiteChrome>
            <div className="flex flex-1 flex-col">{children}</div>
            <SiteChrome>
              <SiteFooter />
            </SiteChrome>
          </ThemeProvider>
        </OwnDomainProvider>
      </body>
    </html>
  );
}
