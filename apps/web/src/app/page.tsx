import {
  Banknote,
  CalendarClock,
  Globe,
  Inbox,
  type LucideIcon,
  PhoneCall,
  Users,
} from 'lucide-react';
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import Image from 'next/image';
import Link from 'next/link';
import { Faq, type FaqItem } from '@/components/marketing/faq';
import { RequestAccess } from '@/components/marketing/request-access';
import { buttonVariants } from '@/components/ui/button';
import { hasSessionCookie } from '@/lib/session-refresh';
import bookingCalendarDark from '@/assets/marketing/booking-calendar-dark.png';
import bookingCalendar from '@/assets/marketing/booking-calendar.png';
import howGuestsBookDark from '@/assets/marketing/how-guests-book-dark.png';
import howGuestsBook from '@/assets/marketing/how-guests-book.png';

export const metadata: Metadata = {
  title: 'Kumpas · Bookings for tours and activities',
  description:
    'Kumpas is booking and business management for service businesses, starting with tour and activity operators in Palawan: departures, an online booking page, deposits to your own PayMongo account.',
};

const features: { icon: LucideIcon; title: string; body: string }[] = [
  {
    icon: CalendarClock,
    title: 'Departures and seats',
    body: 'Schedule trips with a seat limit, in your own timezone. Seats are taken in one step, so two guests can never book the last seat.',
  },
  {
    icon: Globe,
    title: 'Your own booking page',
    body: 'A page for your business with your trips, prices and policies. Guests book on their phone without an account and get a link to their booking.',
  },
  {
    icon: Banknote,
    title: 'Deposits to your PayMongo account',
    body: 'Ask for a deposit per trip. Guests pay on PayMongo’s secure page (card, GCash, Maya or QR Ph, as your account allows), and the money goes to your own PayMongo account.',
  },
  {
    icon: Inbox,
    title: 'Trips on request',
    body: 'Mark a trip “on request” and guests ask first. You approve or decline within 24 hours while their seats are held, and the guest is emailed your answer.',
  },
  {
    icon: PhoneCall,
    title: 'Phone and walk-in bookings',
    body: 'Your team adds bookings too: private trips, child and infant prices, fees, and payments by cash, GCash, Maya or bank transfer recorded on each booking.',
  },
  {
    icon: Users,
    title: 'Your team, your rules',
    body: 'Owner, admin and staff roles. Everyone sees the day’s manifest and the month calendar; only the people you choose change trips, prices and settings.',
  },
];

const steps = [
  {
    title: 'We set up your business',
    body: 'Request access and we create your business on Kumpas. You invite your team.',
  },
  {
    title: 'Add your trips',
    body: 'Prices, fees, deposits and departures, with how many seats each one has.',
  },
  {
    title: 'Share your booking page',
    body: 'Put its link on your Facebook page, in chats, anywhere. Bookings arrive in one place.',
  },
];

const faq: FaqItem[] = [
  {
    question: 'Do my guests need an account?',
    answer:
      'No. Guests book with their name and phone number (and email), and keep a private link to their booking. They can also find it again with their booking reference.',
  },
  {
    question: 'Who receives the deposits?',
    answer:
      'You do. Deposits are paid into your own PayMongo account. Kumpas never holds your guests’ money, and PayMongo’s fees are charged by PayMongo to your account.',
  },
  {
    question: 'Do I have to take payments online?',
    answer:
      'No. Trips without a deposit are booked and paid on the day, and your team records cash, GCash, Maya and bank transfer payments on each booking.',
  },
  {
    question: 'Can I sign up myself?',
    answer:
      'Not yet. During the pilot we set up each business ourselves, so request access and we will get in touch.',
  },
];

const CALENDAR_ALT =
  'The Kumpas bookings calendar: a month of departures with their guests, two closed days, and a guest request waiting for an answer.';
const STEPS_ALT =
  'How guests book a trip in four steps: pick a date and time, say who is coming, pay the deposit, and get confirmed with a booking reference.';

export default async function HomePage() {
  const signedIn = hasSessionCookie((await headers()).get('cookie'));
  const primary = signedIn ? (
    <Link href="/start" className={buttonVariants({ size: 'lg' })}>
      Open Kumpas
    </Link>
  ) : (
    <RequestAccess />
  );
  return (
    <main className="mx-auto flex w-full max-w-6xl flex-col gap-20 px-4 py-14 sm:px-6 sm:py-20">
      <section className="grid items-center gap-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
        <div>
          <p className="inline-flex rounded-full bg-sky-50 px-3 py-1 text-sm font-medium text-sky-800 dark:bg-sky-950 dark:text-sky-200">
            Now piloting in Palawan
          </p>
          <h1 className="mt-4 font-display text-4xl font-bold tracking-tight sm:text-5xl">
            Bookings for tours and activities
          </h1>
          <p className="mt-5 max-w-xl text-base text-muted-foreground sm:text-lg">
            Kumpas is booking and business management for service businesses, starting with tour and
            activity operators in Palawan: departures, an online booking page, deposits to your own
            PayMongo account.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-3">
            {primary}
            <Link href="/pricing" className={buttonVariants({ variant: 'outline', size: 'lg' })}>
              See pricing
            </Link>
          </div>
        </div>
        {/* One picture per theme. The dark one is lazy, so light pages never fetch it;
            the light hero is preloaded, so dark pages fetch it as well. */}
        <div>
          <Image
            src={bookingCalendar}
            alt={CALENDAR_ALT}
            priority
            sizes="(min-width: 1024px) 600px, 100vw"
            className="h-auto w-full rounded-xl border bg-card shadow-lg dark:hidden"
          />
          <Image
            src={bookingCalendarDark}
            alt={CALENDAR_ALT}
            sizes="(min-width: 1024px) 600px, 100vw"
            className="hidden h-auto w-full rounded-xl border bg-card shadow-lg dark:block"
          />
        </div>
      </section>

      <section aria-labelledby="features-heading" className="grid gap-8">
        <h2
          id="features-heading"
          className="font-display text-3xl font-semibold tracking-tight sm:text-4xl"
        >
          Everything a tour operator runs on
        </h2>
        <ul className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {features.map(({ icon: Icon, title, body }) => (
            <li key={title} className="grid content-start gap-3 rounded-xl border bg-card p-6">
              <span className="inline-flex size-10 items-center justify-center rounded-md bg-accent text-primary">
                <Icon aria-hidden="true" className="size-5" />
              </span>
              <h3 className="font-semibold">{title}</h3>
              <p className="text-sm text-muted-foreground">{body}</p>
            </li>
          ))}
        </ul>
      </section>

      <section
        aria-labelledby="steps-heading"
        className="grid items-center gap-12 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]"
      >
        <div>
          <Image
            src={howGuestsBook}
            alt={STEPS_ALT}
            sizes="(min-width: 1024px) 600px, 100vw"
            className="h-auto w-full rounded-xl border dark:hidden"
          />
          <Image
            src={howGuestsBookDark}
            alt={STEPS_ALT}
            sizes="(min-width: 1024px) 600px, 100vw"
            className="hidden h-auto w-full rounded-xl border dark:block"
          />
        </div>
        <div className="grid gap-8">
          <h2
            id="steps-heading"
            className="font-display text-3xl font-semibold tracking-tight sm:text-4xl"
          >
            How it works
          </h2>
          <ol className="grid gap-6">
            {steps.map((step, i) => (
              <li key={step.title} className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1">
                <span
                  aria-hidden="true"
                  className="row-span-2 inline-flex size-9 items-center justify-center rounded-full bg-accent font-display text-sm font-semibold text-primary"
                >
                  {i + 1}
                </span>
                <h3 className="text-lg font-semibold">{step.title}</h3>
                <p className="text-sm text-muted-foreground">{step.body}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section aria-labelledby="faq-heading" className="mx-auto grid w-full max-w-3xl gap-8">
        <h2
          id="faq-heading"
          className="font-display text-3xl font-semibold tracking-tight sm:text-4xl"
        >
          Questions
        </h2>
        <Faq items={faq} firstOpen />
      </section>

      <section
        aria-labelledby="cta-heading"
        className="flex flex-col items-start gap-6 rounded-2xl bg-brand p-8 text-brand-foreground sm:p-10 md:flex-row md:items-center md:justify-between"
      >
        <div className="grid gap-2">
          <h2 id="cta-heading" className="font-display text-3xl font-semibold tracking-tight">
            What does it cost?
          </h2>
          <p className="text-slate-300">Free for businesses in the Palawan pilot.</p>
        </div>
        <div className="flex flex-wrap gap-3">
          <Link
            href="/pricing"
            className={buttonVariants({
              variant: 'outline',
              size: 'lg',
              className:
                // The outline variant's dark: styles would win over these on the navy panel.
                'border-transparent bg-white text-brand hover:bg-slate-100 hover:text-brand dark:border-transparent dark:bg-white dark:hover:bg-slate-100',
            })}
          >
            See pricing
          </Link>
          {primary}
        </div>
      </section>
    </main>
  );
}
