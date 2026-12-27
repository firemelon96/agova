import { SERVICE_LIMIT_DEFAULT } from '@agova/validation';
import { Check } from 'lucide-react';
import type { ReactNode } from 'react';
import { BookingScene } from '@/components/marketing/booking-scene';
import { BusinessNameField, BusinessNameProvider } from '@/components/marketing/business-name';
import { Faq, type FaqItem } from '@/components/marketing/faq';
import { PhoneBar } from '@/components/marketing/phone-bar';
import { type PlanParam, RequestAccess } from '@/components/marketing/request-access';
import { HERO_FORM_MARKER, sectionHeading, SITE_WIDTH } from '@/components/marketing/styles';
import { VideoDemo } from '@/components/marketing/video-demo';
import { marketingMetadata, structuredData } from '@/lib/site';
import { cn } from '@/lib/utils';

const DESCRIPTION =
  'Let guests book tours online and pay deposits by GCash, Maya or card, straight to your PayMongo account. Free for Palawan operators during the pilot.';

export const metadata = marketingMetadata({
  path: '/',
  title: 'Online Booking System for Tour Operators in Palawan | Kumpas',
  description: DESCRIPTION,
});

const comparison = [
  {
    moment: 'A guest asks which days are free',
    chat: 'You look it up and reply',
    kumpas: 'They see open days and seats left',
  },
  {
    moment: 'A guest sends a deposit',
    chat: 'You check a screenshot',
    kumpas: 'PayMongo confirms it, and the booking is marked paid',
  },
  {
    moment: 'Two guests want the last seat',
    chat: 'Whoever you answer first',
    kumpas: 'The first to book gets it. It can’t be sold twice',
  },
  {
    moment: 'Your guide asks who is coming',
    chat: 'You scroll back through chats',
    kumpas: 'They open the day’s guest list',
  },
];

const money = [
  {
    title: 'Your guest pays ₱1,080',
    body: 'A 30% deposit on a ₱3,600 tour, on PayMongo’s secure page.',
  },
  {
    title: 'It goes to your PayMongo',
    body: 'Straight to your own account. Kumpas never holds it.',
  },
  {
    title: 'You collect ₱2,520 on the day',
    body: 'Your team records it on the booking, in cash or online.',
  },
];

const guests = [
  { name: 'Maria Santos', who: '2 adults', due: '₱2,520 to collect', paid: false },
  { name: 'Jun Reyes', who: '4 adults', due: 'Paid in full', paid: true },
  { name: 'Ana Lim', who: '2 adults, walk-in', due: '₱3,600 to collect', paid: false },
];

const running = [
  {
    title: 'Seat limits on every departure',
    body: 'Set how many can go, and Kumpas stops at the last seat.',
  },
  {
    title: 'Phone and walk-in bookings',
    body: 'Add them yourself, so one list holds everyone.',
  },
  {
    title: 'Trips on request',
    body: 'Approve or decline within 24 hours while the seats are held.',
  },
  {
    title: 'Accounts for your team',
    body: 'Staff see the day. Only the people you choose change prices.',
  },
];

const plans: { id: PlanParam; name: string; summary: string; features: string[] }[] = [
  {
    id: 'booking-page',
    name: 'Booking page and widget',
    summary: 'You have a website, or only need a link to share.',
    features: [
      'Your own booking page and link',
      'A Book button for your website',
      'Deposits to your PayMongo account',
      'Phone, walk-in and on-request bookings',
      // Not "unlimited trips", as on the board: each business has a limit on its services.
      `Up to ${SERVICE_LIMIT_DEFAULT} trips. Need more? Just ask.`,
      'Unlimited bookings, with team accounts',
    ],
  },
  {
    id: 'website',
    name: 'Website',
    summary: 'You want a website with booking built in.',
    features: [
      'Everything in Booking page and widget',
      'A website from a ready design',
      'Your logo, colour, fonts and cover photo',
      'About, guest quotes, FAQ and contact',
      'Your trips appear on it by themselves',
    ],
  },
];

const start = [
  {
    title: 'Tell us about your business',
    body: 'A short form, about two minutes. No passwords or keys.',
  },
  {
    title: 'We create your account',
    body: 'You get an email to sign in. Add your trips and link PayMongo.',
  },
  {
    title: 'Share your link',
    body: 'Post it on Facebook, send it in chat, or add the Book button to your site.',
  },
];

const faq: FaqItem[] = [
  {
    question: 'Can guests pay the deposit with GCash?',
    answer:
      'Yes. Deposits are paid on PayMongo’s secure page by GCash, Maya, QR Ph or card, as your PayMongo account allows.',
  },
  {
    question: 'Do I need a website to take bookings online?',
    answer:
      'No. Kumpas gives you a booking page with its own link to share on Facebook or in chat. If you want a full website, choose the Website plan.',
  },
  {
    question: 'Can I add a Book button to the website I already have?',
    answer:
      'Yes. Copy a trip’s code from Kumpas and paste it into your site. Guests choose a date, give their details and go to PayMongo from a window over your page.',
  },
  {
    question: 'Who receives the deposits?',
    answer: 'You do. The money goes to your own PayMongo account. Kumpas never holds it.',
  },
  {
    question: 'Is it really free?',
    answer:
      'Yes, during the Palawan pilot. Your only cost is PayMongo’s own fee on online deposits. We’ll announce paid plans before the pilot ends, and nothing is charged without notice.',
  },
  {
    question: 'Do my guests need an account?',
    answer:
      'No. They book with their name and phone number, and keep a private link to their booking.',
  },
  {
    question: 'Do I have to take payments online?',
    answer:
      'No. Trips without a deposit are paid on the day, and your team records the payment on the booking.',
  },
  {
    question: 'Who can join the pilot?',
    answer:
      'Tour and activity operators in Palawan. Businesses elsewhere can request access too, and we’ll tell you when Kumpas is ready for you.',
  },
];

/** A full-width band of the page. `heading` is the id of its h2. */
function Band({
  id,
  heading,
  className,
  children,
}: {
  id?: string;
  heading: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      aria-labelledby={heading}
      className={cn('scroll-mt-[60px] py-13 md:scroll-mt-[72px] md:py-24', className)}
    >
      <div className={SITE_WIDTH}>{children}</div>
    </section>
  );
}

function Tick({ className }: { className?: string }) {
  return (
    <Check
      aria-hidden="true"
      strokeWidth={2.6}
      className={cn('mt-px size-5.5 shrink-0 text-primary', className)}
    />
  );
}

/**
 * The home page (Claude Design board "Marketing page, improved for search and requests", owner
 * decision 2026-12-25). Everything it says is in the HTML; scripts run only the name field, the
 * video choice and Play, and the bar on phones. The blue bands use the light theme in both themes:
 * white words are readable on that blue only.
 */
export default function HomePage() {
  return (
    <BusinessNameProvider>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: structuredData(DESCRIPTION) }}
      />
      <main className="flex flex-col text-base" data-smooth-scroll="">
        <section
          aria-labelledby="hero-heading"
          className="light bg-primary pt-9 pb-11 text-primary-foreground md:pt-18 md:pb-19"
        >
          <div
            className={cn(SITE_WIDTH, 'flex flex-col gap-9 xl:flex-row xl:items-center xl:gap-14')}
          >
            <div className="grid min-w-0 flex-1 gap-5 md:gap-6">
              <h1
                id="hero-heading"
                className="font-display text-[38px] leading-[1.15] font-bold tracking-[-0.03em] text-balance md:text-[58px] md:leading-[1.06]"
              >
                Online booking system for tour operators in Palawan
              </h1>
              <p className="max-w-[520px] text-lg md:text-xl md:leading-[1.5]">
                Guests pick a date and pay the deposit by GCash, Maya or card. You see the booking
                at once, and the money goes to your own PayMongo account.
              </p>
              <BusinessNameField marker={HERO_FORM_MARKER} />
              <p className="flex gap-2.5">
                <Tick className="text-current" />
                Free during the pilot. We set it up with you.
              </p>
            </div>
            <BookingScene />
          </div>
        </section>

        <Band heading="compare-heading" className="bg-card dark:bg-background">
          <h2 id="compare-heading" className={cn(sectionHeading, 'max-w-[760px]')}>
            Fewer messages. No double bookings.
          </h2>
          {/* A table on wide screens and the same words as a list on phones. */}
          <table className="mt-11 w-full border-collapse text-left text-[17px] max-md:hidden">
            <thead>
              <tr>
                <td className="w-[32%]" />
                <th scope="col" className="w-[28%] px-6 py-4 font-semibold text-muted-foreground">
                  In chat
                </th>
                <th
                  scope="col"
                  className="rounded-t-xl bg-accent px-6 py-4 font-semibold text-info-text"
                >
                  With Kumpas
                </th>
              </tr>
            </thead>
            <tbody>
              {comparison.map((row) => (
                <tr key={row.moment} className="border-t">
                  <th scope="row" className="py-5 pr-6 font-semibold">
                    {row.moment}
                  </th>
                  <td className="px-6 py-5 text-muted-foreground">{row.chat}</td>
                  <td className="bg-accent px-6 py-5">
                    <span className="flex gap-2.5">
                      <Tick />
                      {row.kumpas}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <ul className="mt-7 md:hidden">
            {comparison.map((row) => (
              <li key={row.moment} className="grid gap-1.5 border-t py-4.5">
                <h3 className="text-[17px] font-semibold">{row.moment}</h3>
                <p className="text-muted-foreground">
                  In chat: {row.chat.charAt(0).toLowerCase() + row.chat.slice(1)}.
                </p>
                <p className="flex gap-2 font-medium">
                  <Tick className="size-5" />
                  {row.kumpas}.
                </p>
              </li>
            ))}
          </ul>
        </Band>

        <Band id="how" heading="how-heading" className="bg-accent dark:bg-card">
          <VideoDemo />
        </Band>

        <Band heading="money-heading" className="bg-brand text-brand-foreground dark:bg-background">
          <div className="grid gap-8 lg:grid-cols-2 lg:items-center lg:gap-18">
            <div>
              <h2 id="money-heading" className={sectionHeading}>
                Take GCash deposits without checking screenshots
              </h2>
              <p className="mt-6 font-display text-[64px] leading-none font-bold tracking-[-0.04em] text-highlight md:text-[96px]">
                ₱0
              </p>
              <p className="mt-2 text-lg">
                Kumpas’s cut of every booking in the pilot. PayMongo charges its own fee to your
                account.
              </p>
            </div>
            <ol>
              {money.map((step, i) => (
                <li key={step.title} className="flex gap-5 border-t border-white/25 py-5.5">
                  <span
                    aria-hidden="true"
                    className="w-6 shrink-0 font-display text-[22px] leading-7 font-bold text-highlight"
                  >
                    {i + 1}
                  </span>
                  <div>
                    <h3 className="font-display text-[22px] leading-7 font-bold tracking-tight">
                      {step.title}
                    </h3>
                    <p className="mt-1 text-slate-300">{step.body}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </Band>

        <Band heading="today-heading" className="bg-card">
          <div className="grid gap-8 lg:grid-cols-2 lg:items-center lg:gap-20">
            <div
              role="img"
              aria-label="The guest list for Tour A at 08:00 on Saturday 19 December, with what each guest still owes"
              className="overflow-hidden rounded-[14px] border bg-card shadow-lg max-lg:order-last"
            >
              <p className="px-5 py-4.5">
                <b className="block font-display text-xl font-bold">Tour A, 08:00</b>
                <span className="text-muted-foreground">Sat, 19 Dec. 8 of 19 seats taken</span>
              </p>
              {guests.map((g) => (
                <p
                  key={g.name}
                  className="flex items-center justify-between gap-3 border-t px-5 py-3.5"
                >
                  <span>
                    <b className="block font-semibold">{g.name}</b>
                    <span className="text-[15px] text-muted-foreground">{g.who}</span>
                  </span>
                  <span
                    className={cn(
                      'text-right text-[15px] font-semibold',
                      g.paid ? 'text-success-text' : 'text-warning-text',
                    )}
                  >
                    {g.due}
                  </span>
                </p>
              ))}
            </div>
            <div>
              <h2 id="today-heading" className={sectionHeading}>
                Know who is on the boat today
              </h2>
              <ul className="mt-6 grid gap-5">
                {running.map((point) => (
                  <li key={point.title} className="flex gap-3.5">
                    <Tick className="size-6" />
                    <div>
                      <h3 className="text-lg leading-6 font-semibold">{point.title}</h3>
                      <p className="mt-0.5 text-muted-foreground">{point.body}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </Band>

        <Band id="plans" heading="plans-heading" className="bg-muted dark:bg-background">
          <h2 id="plans-heading" className={sectionHeading}>
            Two plans, both free during the pilot
          </h2>
          <p className="mt-3 max-w-[640px] text-lg text-muted-foreground">
            You can change plan at any time. Paid plans will be announced before the pilot ends, and
            nothing is charged without notice.
          </p>
          <div className="mt-7 grid gap-6 md:mt-11 md:grid-cols-2">
            {plans.map((plan) => (
              <article
                key={plan.id}
                className="flex flex-col gap-4.5 rounded-2xl border bg-card p-6 lg:p-9"
              >
                <div>
                  <h3 className="font-display text-[26px] leading-8 font-bold tracking-tight">
                    {plan.name}
                  </h3>
                  <p className="mt-1.5 text-muted-foreground">{plan.summary}</p>
                </div>
                <p>
                  <b className="font-display text-[40px] leading-11 font-bold tracking-[-0.03em]">
                    Free
                  </b>{' '}
                  during the pilot
                </p>
                <RequestAccess plan={plan.id} planName={plan.name} />
                <ul className="grid gap-2.5">
                  {plan.features.map((feature) => (
                    <li key={feature} className="flex gap-2.5">
                      <Tick />
                      {feature}
                    </li>
                  ))}
                </ul>
              </article>
            ))}
          </div>
        </Band>

        <Band heading="start-heading" className="bg-card">
          <h2 id="start-heading" className={cn(sectionHeading, 'max-w-[720px]')}>
            Start taking online bookings in three steps
          </h2>
          <ol className="mt-7 grid gap-7 md:mt-11 md:grid-cols-3 md:gap-10">
            {start.map((step, i) => (
              <li key={step.title} className="border-t-[3px] border-primary pt-4.5">
                <h3 className="font-display text-[22px] leading-7 font-bold tracking-tight">
                  {i + 1}. {step.title}
                </h3>
                <p className="mt-1.5 text-muted-foreground">{step.body}</p>
              </li>
            ))}
          </ol>
        </Band>

        <Band id="questions" heading="questions-heading" className="bg-card pt-0 md:pt-0">
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] lg:gap-18">
            <h2 id="questions-heading" className={sectionHeading}>
              Questions operators ask
            </h2>
            <Faq items={faq} firstOpen plain />
          </div>
        </Band>

        <Band heading="cta-heading" className="light bg-primary text-primary-foreground">
          <div className="grid gap-8 lg:grid-cols-2 lg:items-center lg:gap-18">
            <h2 id="cta-heading" className={sectionHeading}>
              Get your booking page in the Palawan pilot
            </h2>
            <BusinessNameField />
          </div>
        </Band>
        <PhoneBar />
      </main>
    </BusinessNameProvider>
  );
}
