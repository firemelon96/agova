import { Check } from 'lucide-react';
import type { Metadata } from 'next';
import { Faq, type FaqItem } from '@/components/marketing/faq';
import { RequestAccess } from '@/components/marketing/request-access';
import { Badge } from '@/components/ui/badge';

export const metadata: Metadata = {
  title: 'Pricing · Kumpas',
  description:
    'Kumpas is free for businesses in the Palawan pilot. Paid plans will be announced before the pilot ends, with notice before any charge.',
};

const included = [
  'Your own booking page, on phones and computers',
  'As many trips, departures and bookings as you need',
  'Online deposits to your own PayMongo account',
  'Trips on request, approved by you',
  'Phone and walk-in bookings, with recorded payments',
  'Owner, admin and staff accounts for your team',
  'Email notices for you and your guests',
  'Set-up help from the Kumpas team',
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
 * Pricing (owner decision, 2026-12-09): the pilot offer only. Prices are not decided yet
 * (PD-008), so no plan or amount is shown beyond the pilot.
 */
export default function PricingPage() {
  return (
    <main className="flex flex-col">
      <section className="mx-auto grid w-full max-w-6xl gap-12 px-4 py-16 sm:px-6 sm:py-24 lg:grid-cols-[1fr_minmax(0,28rem)] lg:items-start">
        <div>
          <p className="text-sm font-medium text-primary">Pricing</p>
          <h1 className="mt-3 font-display text-4xl font-bold tracking-tight sm:text-5xl lg:text-hero">
            Free while we pilot in Palawan.
          </h1>
          <p className="mt-6 max-w-xl text-base text-muted-foreground sm:text-lg">
            Businesses in the pilot use all of Kumpas at no cost. Paid plans will be announced
            before the pilot ends, with notice before anything is charged.
          </p>
        </div>

        <section
          aria-labelledby="plan-heading"
          className="grid gap-6 rounded-xl border bg-card p-6 sm:p-8"
          data-testid="pilot-plan"
        >
          <div className="flex items-center justify-between gap-3">
            <h2 id="plan-heading" className="text-lg font-semibold">
              Pilot
            </h2>
            <Badge variant="info">Palawan pilot</Badge>
          </div>
          <p>
            <span className="font-display text-5xl font-bold tracking-tight">₱0</span>
            <span className="ml-2 text-sm text-muted-foreground">during the pilot</span>
          </p>
          <ul className="grid gap-3 text-sm">
            {included.map((item) => (
              <li key={item} className="flex gap-3">
                <Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-success-text" />
                {item}
              </li>
            ))}
          </ul>
          <RequestAccess className="w-full" />
          <p className="text-xs text-muted-foreground">
            PayMongo&apos;s fees on online deposits are charged by PayMongo to your account.
          </p>
        </section>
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
