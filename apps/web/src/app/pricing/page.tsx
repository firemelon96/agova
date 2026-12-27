import { SERVICE_LIMIT_DEFAULT } from '@agova/validation';
import { Check } from 'lucide-react';
import { Faq, type FaqItem } from '@/components/marketing/faq';
import { type PlanParam, RequestAccess } from '@/components/marketing/request-access';
import { SITE_WIDTH } from '@/components/marketing/styles';
import { Badge } from '@/components/ui/badge';
import { marketingMetadata } from '@/lib/site';
import { cn } from '@/lib/utils';

export const metadata = marketingMetadata({
  path: '/pricing',
  title: 'Pricing · Kumpas',
  description:
    'Two plans, a booking page and widget or a full website, both free for businesses in the Palawan pilot. Paid plans will be announced before the pilot ends, with notice before any charge.',
});

/** In both plans (ADR-0017: every business keeps the basic booking page). */
const included = [
  'Your own booking page, on phones and computers',
  'A booking widget for your own website',
  `Up to ${SERVICE_LIMIT_DEFAULT} trips. Need more? Just ask.`,
  'As many departures and bookings as you need',
  'Online deposits to your own PayMongo account',
  'Trips on request, approved by you',
  'Phone and walk-in bookings, with recorded payments',
  'Owner, admin and staff accounts for your team',
  'Email notices for you and your guests',
  'Set-up help from the Kumpas team',
];

interface Plan {
  id: PlanParam;
  name: string;
  summary: string;
  features: string[];
}

const plans: Plan[] = [
  {
    id: 'booking-page',
    name: 'Booking page and widget',
    summary: 'For businesses that already have a website, or only need a booking page.',
    features: included,
  },
  {
    id: 'website',
    name: 'Website',
    summary: 'For businesses that want a website without building one.',
    features: [
      'Everything in Booking page and widget',
      'A website made from a ready design: your story, trips, guest quotes, FAQ and contact',
      'Your brand colour and fonts',
      'Published at its own Kumpas link, with your own domain name later',
    ],
  },
];

const faq: FaqItem[] = [
  {
    question: 'Is it really free?',
    answer:
      'Yes. Kumpas charges pilot businesses nothing during the pilot. The only costs are PayMongo’s own fees on online deposits, which PayMongo charges to your account, as it would without Kumpas.',
  },
  {
    question: 'Does Kumpas take a cut of my bookings?',
    answer:
      'No. Deposits go straight to your PayMongo account, and Kumpas never holds your guests’ money.',
  },
  {
    question: 'How do I choose a plan?',
    answer:
      'Tell the Kumpas team which plan you want, and we switch it for you. You can change plans at any time; if you leave the Website plan, your website comes down and your draft is kept.',
  },
  {
    question: 'What happens when the pilot ends?',
    answer:
      'We will announce paid plans before the pilot ends, based on what pilot businesses tell us. Nothing is charged without notice, and you decide whether to continue.',
  },
  {
    question: 'Who can join the pilot?',
    answer:
      'Tour and activity operators in Palawan, such as island hopping, dive trips and scheduled transfers. Other businesses can request access too, and we will let you know when Kumpas is ready for you.',
  },
];

/**
 * Pricing (owner decisions 2026-12-09 and 2026-12-12, ADR-0017): two plans, both free in the
 * pilot. Prices are not decided (PD-008), so no amount is shown beyond the pilot.
 */
export default function PricingPage() {
  return (
    <main className="flex flex-col">
      <section className={cn(SITE_WIDTH, 'grid gap-12 py-16 sm:py-24')}>
        <div>
          <p className="text-sm font-medium text-primary">Pricing</p>
          <h1 className="mt-3 font-display text-4xl font-bold tracking-tight sm:text-5xl lg:text-hero">
            Free while we pilot in Palawan.
          </h1>
          <p className="mt-6 max-w-2xl text-base text-muted-foreground sm:text-lg">
            Choose a booking page and widget, or a full website. Businesses in the pilot use either
            plan at no cost. Paid plans will be announced before the pilot ends, with notice before
            anything is charged.
          </p>
        </div>

        <div className="grid gap-6 lg:grid-cols-2">
          {plans.map((plan) => (
            <section
              key={plan.id}
              aria-labelledby={`plan-${plan.id}-heading`}
              className="flex flex-col gap-6 rounded-xl border bg-card p-6 sm:p-8"
              data-testid={`plan-${plan.id}`}
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 id={`plan-${plan.id}-heading`} className="text-lg font-semibold">
                  {plan.name}
                </h2>
                <Badge variant="info">Palawan pilot</Badge>
              </div>
              <p className="text-sm text-muted-foreground">{plan.summary}</p>
              <p>
                <span className="font-display text-5xl font-bold tracking-tight">₱0</span>
                <span className="ml-2 text-sm text-muted-foreground">during the pilot</span>
              </p>
              <ul className="grid gap-3 text-sm">
                {plan.features.map((item) => (
                  <li key={item} className="flex gap-3">
                    <Check
                      aria-hidden="true"
                      className="mt-0.5 size-4 shrink-0 text-success-text"
                    />
                    {item}
                  </li>
                ))}
              </ul>
              <RequestAccess plan={plan.id} planName={plan.name} className="mt-auto w-full" />
            </section>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">
          PayMongo&apos;s fees on online deposits are charged by PayMongo to your account.
        </p>
      </section>
      <section aria-labelledby="pricing-faq-heading" className="border-t bg-card">
        <div className="mx-auto grid w-full max-w-3xl gap-8 px-4 py-16 sm:px-6 sm:py-20">
          <h2
            id="pricing-faq-heading"
            className="font-display text-3xl font-semibold tracking-tight sm:text-4xl"
          >
            Pricing questions
          </h2>
          <Faq items={faq} />
        </div>
      </section>
    </main>
  );
}
