import Link from 'next/link';
import { getServerEnv } from '@/env';
import { contactHref, CONTACT_SUBJECT } from '@/lib/contact';
import { ThemeMenu } from './theme-menu';

const linkClass = 'underline-offset-4 hover:text-foreground hover:underline';

export function SiteFooter() {
  const contact = contactHref(getServerEnv().CONTACT_EMAIL, CONTACT_SUBJECT);
  return (
    <footer className="border-t" data-site-chrome="">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-3 px-4 py-6 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <div className="flex items-center justify-between gap-3">
          <p>Kumpas · Business in Motion.</p>
          <ThemeMenu />
        </div>
        <nav aria-label="Footer">
          <ul className="flex flex-wrap gap-x-4 gap-y-2">
            <li>
              <Link href="/pricing" className={linkClass}>
                Pricing
              </Link>
            </li>
            <li>
              <Link href="/privacy" className={linkClass}>
                Privacy
              </Link>
            </li>
            <li>
              <Link href="/terms" className={linkClass}>
                Terms
              </Link>
            </li>
            {contact && (
              <li>
                <a href={contact} className={linkClass}>
                  Contact
                </a>
              </li>
            )}
            <li>
              <Link href="/status" className={linkClass}>
                System status
              </Link>
            </li>
          </ul>
        </nav>
      </div>
    </footer>
  );
}
