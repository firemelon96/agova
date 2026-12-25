import { headers } from 'next/headers';
import { hasSessionCookie } from '@/lib/session-refresh';
import { SiteHeaderBar } from './site-header-bar';

export async function SiteHeader() {
  // Only picks the button: /start checks the session and sends an ended one to sign in.
  return <SiteHeaderBar signedIn={hasSessionCookie((await headers()).get('cookie'))} />;
}
