import Link from 'next/link';
import { getServerEnv } from '@/env';
import { contactHref, CONTACT_SUBJECT } from '@/lib/contact';
import { NotForGuests, SiteContainer } from './site-container';
import { ThemeMenu } from './theme-menu';

const linkClass = 'underline-offset-4 hover:text-foreground hover:underline';

export function SiteFooter() {
  const contact = contactHref(getServerEnv().CONTACT_EMAIL, CONTACT_SUBJECT);
  return (
    <footer className="border-t" data-site-chrome="">
      <SiteContainer className="flex flex-col gap-3 py-6 text-sm text-muted-foreground lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-center justify-between gap-3">
          <p>Kumpas · Business in Motion.</p>
          <ThemeMenu />
        </div>
        <nav aria-label="Footer">
          <ul className="flex flex-wrap gap-x-5 gap-y-2">
            <NotForGuests>
              <li>
                <Link href="/#how" className={linkClass}>
                  How it works
                </Link>
              </li>
            </NotForGuests>
            <li>
              <Link href="/pricing" className={linkClass}>
                Pricing
              </Link>
            </li>
            <NotForGuests>
              <li>
                <Link href="/#questions" className={linkClass}>
                  Questions
                </Link>
              </li>
            </NotForGuests>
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
      </SiteContainer>
    </footer>
  );
}
