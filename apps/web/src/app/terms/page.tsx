import type { Metadata } from 'next';
import Link from 'next/link';
import { LegalPage, TBC } from '@/components/marketing/legal-page';

export const metadata: Metadata = {
  title: 'Terms of service · Kumpas',
  description: 'The terms for businesses using Kumpas. Draft.',
};

/**
 * Terms of service, draft (owner decision, 2026-12-09). Matches how AGOVA works today:
 * invite-only accounts, a free pilot, deposits through each business's own PayMongo account.
 * Have it reviewed before it takes effect.
 */
export default function TermsPage() {
  return (
    <LegalPage
      title="Terms of service"
      intro="These terms apply to businesses and their team members who use Kumpas. Guests who book through a business's Kumpas page book with that business, under its own terms and policies."
    >
      <section>
        <h2>1. About these terms</h2>
        <p>
          Kumpas is operated by {TBC} (registered business name), {TBC} (address)
          (&quot;Kumpas&quot;, &quot;we&quot;). By using Kumpas you agree to these terms. If you use
          Kumpas for a business, you confirm that you may agree to them for that business.
        </p>
      </section>

      <section>
        <h2>2. The service</h2>
        <p>
          Kumpas is software for managing trips, departures, bookings and payments, with a public
          booking page for each business. Kumpas is not a travel agency, tour operator or booking
          marketplace: each trip is offered and run by the business, and the agreement for it is
          between the business and its guest.
        </p>
      </section>

      <section>
        <h2>3. Accounts</h2>
        <ul>
          <li>
            Accounts are by invitation. We set up each business, and its owner invites others.
          </li>
          <li>
            Keep your sign-in details secret. You are responsible for what happens in your account,
            and the business is responsible for its team members.
          </li>
          <li>
            Each business has one owner, who can invite or remove members and transfer ownership.
          </li>
        </ul>
      </section>

      <section>
        <h2>4. The pilot</h2>
        <p>
          During the pilot Kumpas is free. Features may change while we learn from pilot businesses.
          Before the pilot ends we will announce paid plans; nothing is charged without notice, and
          you decide whether to continue.{' '}
          <Link href="/pricing" className="font-medium underline underline-offset-4">
            See pricing
          </Link>
          .
        </p>
      </section>

      <section>
        <h2>5. Your responsibilities as a business</h2>
        <ul>
          <li>
            Keep your trips, prices, departures, policies and contact details accurate and up to
            date.
          </li>
          <li>Hold the permits, licences and accreditations your trips require.</li>
          <li>
            Honour the bookings you accept, and handle changes, cancellations and refunds with your
            guests under your own policies.
          </li>
          <li>
            Handle your guests&apos; personal information lawfully. You are its controller under the
            Data Privacy Act; Kumpas processes it for you (see our{' '}
            <Link href="/privacy" className="font-medium underline underline-offset-4">
              privacy policy
            </Link>
            ).
          </li>
        </ul>
      </section>

      <section>
        <h2>6. Payments</h2>
        <ul>
          <li>
            Online deposits are paid into your own PayMongo account, under your agreement with
            PayMongo. Kumpas does not receive or hold these funds.
          </li>
          <li>PayMongo&apos;s fees are charged by PayMongo to your account.</li>
          <li>
            Refunds, chargebacks and payment disputes are between you, your guest and PayMongo.
            Kumpas shows what was paid to help you settle them.
          </li>
          <li>
            Only the owner connects a PayMongo account, and keys are stored encrypted. Keep your
            PayMongo account secure; tell us at once if you think your keys were exposed.
          </li>
        </ul>
      </section>

      <section>
        <h2>7. Acceptable use</h2>
        <p>Do not use Kumpas to:</p>
        <ul>
          <li>break the law, or offer trips you may not lawfully run;</li>
          <li>mislead guests, or pretend to be another business or person;</li>
          <li>send spam, or collect information about people without a lawful reason;</li>
          <li>
            try to get around security, access other businesses&apos; data, or overload the service.
          </li>
        </ul>
      </section>

      <section>
        <h2>8. Your data</h2>
        <p>
          Your business&apos;s information and your bookings remain yours. You allow us to store,
          process and display them as needed to provide Kumpas, including on your public booking
          page. We process guests&apos; information only to provide Kumpas to you.
        </p>
      </section>

      <section>
        <h2>9. Availability</h2>
        <p>
          We work to keep Kumpas available and secure, but during the pilot it is provided as it is,
          without a guaranteed level of availability. We may change or stop features, and will give
          notice where we reasonably can.
        </p>
      </section>

      <section>
        <h2>10. Suspension and ending</h2>
        <p>
          You may stop using Kumpas at any time by contacting us. We may suspend or close an account
          that breaks these terms or puts guests, other businesses or Kumpas at risk. What happens
          to your data when you leave, and how you can get a copy, is {TBC}.
        </p>
      </section>

      <section>
        <h2>11. Liability</h2>
        <p>
          Kumpas is not responsible for the trips businesses offer, for disputes between businesses
          and guests, or for PayMongo&apos;s or other providers&apos; services. To the extent the
          law allows, our total liability is limited to {TBC}. Nothing in these terms limits rights
          you have under Philippine law that cannot be limited.
        </p>
      </section>

      <section>
        <h2>12. Governing law</h2>
        <p>
          These terms are governed by the laws of the Philippines. Disputes go to the courts of{' '}
          {TBC}.
        </p>
      </section>

      <section>
        <h2>13. Changes and contact</h2>
        <p>
          We will post changes to these terms on this page and tell businesses using Kumpas by email
          before significant changes take effect. Questions: {TBC}.
        </p>
      </section>
    </LegalPage>
  );
}
