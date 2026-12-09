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
import Link from 'next/link';
import { Faq, type FaqItem } from '@/components/marketing/faq';
import { ProductPreview } from '@/components/marketing/product-preview';
import { RequestAccess } from '@/components/marketing/request-access';
import { buttonVariants } from '@/components/ui/button';
import { hasSessionCookie } from '@/lib/session-refresh';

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
    question: 'What does it cost?',
    answer: (
      <>
        Kumpas is free for businesses in our Palawan pilot.{' '}
        <Link href="/pricing" className="font-medium text-foreground underline underline-offset-4">
          See pricing
        </Link>
        .
      </>
    ),
  },
  {
    question: 'Can I sign up myself?',
    answer:
      'Not yet. During the pilot we set up each business ourselves, so request access and we will get in touch.',
  },
];

export default async function HomePage() {
  const signedIn = hasSessionCookie((await headers()).get('cookie'));
  return (
    <main className="flex flex-col">
      <section className="mx-auto grid w-full max-w-6xl items-center gap-12 px-4 py-16 sm:px-6 sm:py-24 lg:grid-cols-[1.1fr_1fr]">
        <div>
          <p className="text-sm font-medium text-primary">Now piloting in Palawan</p>
          <h1 className="mt-3 font-display text-4xl font-bold tracking-tight sm:text-5xl lg:text-hero">
            Business in Motion.
          </h1>
          <p className="mt-6 max-w-xl text-base text-muted-foreground sm:text-lg">
            Kumpas is booking and business management for service businesses. We are starting with
            tour and activity operators in Palawan: island hopping, dive trips and scheduled
            transfers.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-3">
            {signedIn ? (
              <Link href="/start" className={buttonVariants({ size: 'lg' })}>
                Open Kumpas
              </Link>
            ) : (
              <RequestAccess />
            )}
            <Link href="/pricing" className={buttonVariants({ variant: 'outline', size: 'lg' })}>
              See pricing
            </Link>
          </div>
        </div>
        <ProductPreview />
      </section>

      <section aria-labelledby="features-heading" className="border-t bg-card">
        <div className="mx-auto w-full max-w-6xl px-4 py-16 sm:px-6 sm:py-20">
          <h2
            id="features-heading"
            className="max-w-2xl font-display text-3xl font-semibold tracking-tight sm:text-4xl"
          >
            Everything a departure needs, in one place
          </h2>
          <ul className="mt-10 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {features.map(({ icon: Icon, title, body }) => (
              <li key={title} className="grid content-start gap-3 rounded-lg border p-6">
                <span className="inline-flex size-10 items-center justify-center rounded-md bg-accent text-primary">
                  <Icon aria-hidden="true" className="size-5" />
                </span>
                <h3 className="font-semibold">{title}</h3>
                <p className="text-sm text-muted-foreground">{body}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section aria-labelledby="steps-heading" className="border-t">
        <div className="mx-auto w-full max-w-6xl px-4 py-16 sm:px-6 sm:py-20">
          <h2
            id="steps-heading"
            className="font-display text-3xl font-semibold tracking-tight sm:text-4xl"
          >
            How it works
          </h2>
          <ol className="mt-10 grid gap-6 md:grid-cols-3">
            {steps.map((step, i) => (
              <li key={step.title} className="grid content-start gap-2">
                <span className="font-display text-sm font-semibold text-primary">
                  Step {i + 1}
                </span>
                <h3 className="text-lg font-semibold">{step.title}</h3>
                <p className="text-sm text-muted-foreground">{step.body}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section aria-labelledby="faq-heading" className="border-t bg-card">
        <div className="mx-auto grid w-full max-w-3xl gap-8 px-4 py-16 sm:px-6 sm:py-20">
          <h2
            id="faq-heading"
            className="font-display text-3xl font-semibold tracking-tight sm:text-4xl"
          >
            Questions
          </h2>
          <Faq items={faq} />
        </div>
      </section>

      <section aria-labelledby="cta-heading" className="dark bg-background text-foreground">
        <div className="mx-auto flex w-full max-w-6xl flex-col items-start gap-6 px-4 py-16 sm:px-6 sm:py-20 md:flex-row md:items-center md:justify-between">
          <div className="grid gap-2">
            <h2
              id="cta-heading"
              className="font-display text-3xl font-semibold tracking-tight sm:text-4xl"
            >
              Join the Palawan pilot
            </h2>
            <p className="text-muted-foreground">
              Free for pilot businesses. We set you up and help you get your first bookings.
            </p>
          </div>
          {signedIn ? (
            <Link href="/start" className={buttonVariants({ size: 'lg' })}>
              Open Kumpas
            </Link>
          ) : (
            <RequestAccess />
          )}
        </div>
      </section>
    </main>
  );
}
