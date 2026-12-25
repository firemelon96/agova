import type { Metadata } from 'next';
import { LegalPage } from '@/components/marketing/legal-page';

/** Privacy questions and data requests (owner decision, 2026-12-19). */
const PRIVACY_EMAIL = 'privacy@getkumpas.com';

export const metadata: Metadata = {
  title: 'Privacy policy · Kumpas',
  description: 'How Kumpas collects, uses and protects personal information. Draft.',
};

/**
 * Privacy policy, draft (owner decision, 2026-12-09). Written for the Philippine Data Privacy
 * Act of 2012 (RA 10173) from what AGOVA actually stores; keep it in step with the schema and
 * the processors in use, and have it reviewed before it takes effect.
 */
export default function PrivacyPage() {
  return (
    <LegalPage
      title="Privacy policy"
      intro="This policy explains what personal information Kumpas collects, why, who it is shared with, and the rights you have under the Philippine Data Privacy Act of 2012 (Republic Act No. 10173)."
    >
      <section>
        <h2>1. Who we are</h2>
        <p>
          Kumpas is booking and business management software for service businesses. It is operated
          by Almujahid I. Jamion, an individual doing business as Kumpas, of Sta. Monica Puerto
          Princesa City. For privacy questions or requests, contact our data protection officer at{' '}
          <a href={`mailto:${PRIVACY_EMAIL}`} className="font-medium underline underline-offset-4">
            {PRIVACY_EMAIL}
          </a>
          .
        </p>
      </section>

      <section>
        <h2>2. Our two roles</h2>
        <ul>
          <li>
            For the people who use Kumpas to run a business (owners, admins and staff), Kumpas
            decides how their account information is used: we are its{' '}
            <strong>personal information controller</strong>.
          </li>
          <li>
            For guests who book with a business through Kumpas, the business decides how their
            information is used: the business is the controller, and Kumpas processes it on the
            business&apos;s behalf as its <strong>personal information processor</strong>. Guests
            should contact the business first; we help the business answer.
          </li>
        </ul>
      </section>

      <section>
        <h2>3. What we collect</h2>
        <ul>
          <li>
            <strong>Accounts:</strong> name, email address, a password (stored only as a secure
            hash, never in readable form), and, if you sign in with Google, your Google account
            identifier. For each signed-in session: its IP address and browser.
          </li>
          <li>
            <strong>Businesses:</strong> the business&apos;s name, contact details, description,
            location, links, booking policies, trips, prices, departures, the photos and logo it
            uploads, and who is a member with which role.
          </li>
          <li>
            <strong>Bookings:</strong> the guest&apos;s name, phone number and email address (when
            given), the trip and date, how many adults, children and infants travel (numbers only,
            no names), for a transfer the pick-up place and, when given, the drop-off place (such as
            a hotel or an address), any notes, the price, payments and refunds, status changes, and
            which team member made each change. Pick-up and drop-off places are shown on the booking
            and to the business, and are never put in emails.
          </li>
          <li>
            <strong>Online payments:</strong> card and e-wallet details are entered on
            PayMongo&apos;s page and never reach Kumpas. We keep the payment&apos;s amount, method,
            status and PayMongo&apos;s reference. A business&apos;s PayMongo keys are stored
            encrypted.
          </li>
          <li>
            <strong>Requests for access:</strong> when you ask for a Kumpas account on this site,
            your name, mobile number, email address and what you tell us about your business. They
            are emailed to the Kumpas team and not saved in Kumpas itself.
          </li>
          <li>
            <strong>Emails:</strong> copies of some emails we send to businesses (such as security
            notices), with the address they were sent to.
          </li>
          <li>
            <strong>Technical records:</strong> our servers log requests (IP address, browser,
            address requested, time) to keep Kumpas secure and working. Passwords, session tokens
            and the private part of booking links are removed from these logs.
          </li>
        </ul>
      </section>

      <section>
        <h2>4. Why we use it</h2>
        <ul>
          <li>To set up an account you asked for, and contact you about it.</li>
          <li>To provide Kumpas: accounts, bookings, booking pages, payments and emails.</li>
          <li>
            To keep Kumpas secure: sign-in checks, limits on repeated requests, and investigating
            misuse.
          </li>
          <li>To answer support requests and tell you about changes to the service.</li>
          <li>To meet legal obligations, such as tax and accounting rules.</li>
        </ul>
        <p>
          We rely on your consent (for requests for access), our agreement with you (to provide the
          service), our legitimate interest in keeping Kumpas secure, and our legal obligations. We
          do not sell personal information and do not use it for advertising.
        </p>
      </section>

      <section>
        <h2>5. Cookies</h2>
        <p>
          Kumpas uses only the cookies it needs: one that keeps you signed in, and one that
          remembers which business you opened last. There are no advertising or analytics cookies,
          and our pages load no third-party scripts.
        </p>
      </section>

      <section>
        <h2>6. Who we share it with</h2>
        <ul>
          <li>
            <strong>The business you book with</strong> sees your booking and contact details.
          </li>
          <li>
            <strong>PayMongo</strong> processes online deposits for the business, under its own
            privacy policy, through the business&apos;s own PayMongo account.
          </li>
          <li>
            <strong>Resend</strong> delivers our emails.
          </li>
          <li>
            <strong>Sentry</strong> receives reports of errors in Kumpas, in the European Union. We
            remove contact details, account details and addresses from them before they are sent.
          </li>
          <li>
            <strong>Google</strong>, only if you choose to sign in with Google.
          </li>
          <li>
            <strong>Hostinger</strong> runs the server that stores Kumpas&apos;s data, in Malaysia -
            Kuala Lumpur.
          </li>
          <li>
            <strong>Cloudflare</strong> stores the photos and logos businesses upload, and the
            backup copies of our database in a separate private storage area.
          </li>
          <li>Authorities, when the law requires it.</li>
        </ul>
        <p>
          Some of these providers may process information outside the Philippines. We use providers
          that protect it, and we remain responsible for it.
        </p>
      </section>

      <section>
        <h2>7. How long we keep it</h2>
        <ul>
          <li>
            <strong>Accounts and businesses:</strong> while the account or business uses Kumpas.
          </li>
          <li>
            <strong>Bookings and guests&apos; details:</strong> while the business uses Kumpas, for
            as long as the business decides; the business is responsible for keeping or deleting its
            own records as the law requires.
          </li>
          <li>
            <strong>When a business leaves, or asks us to:</strong> we delete its information,
            including its guests&apos; details, within 30 days. A guest who asks us directly is
            referred to the business, and we help it answer.
          </li>
          <li>
            <strong>Requests for access:</strong> in our mailbox while we set up your account and
            keep in touch about it. Ask us to delete yours at any time.
          </li>
          <li>
            <strong>Backups:</strong> copies of our database expire within 8 weeks, so deleted
            information is gone from them by then.
          </li>
          <li>
            <strong>Server logs:</strong> up to 14 days, then deleted.
          </li>
          <li>
            <strong>Error reports in Sentry:</strong> 30 days.
          </li>
        </ul>
      </section>

      <section>
        <h2>8. How we protect it</h2>
        <p>
          Connections are encrypted, passwords are hashed, payment keys are encrypted, and each team
          member sees only what their role allows. Every business&apos;s data is kept separate from
          other businesses&apos;. If a breach affects your information, we will notify you and the
          National Privacy Commission as the law requires.
        </p>
      </section>

      <section>
        <h2>9. Your rights</h2>
        <p>Under the Data Privacy Act you have the right to:</p>
        <ul>
          <li>be informed about how your information is used;</li>
          <li>access your information;</li>
          <li>object to its use;</li>
          <li>have it corrected;</li>
          <li>have it erased or blocked;</li>
          <li>receive it in a portable form;</li>
          <li>be indemnified for damages; and</li>
          <li>file a complaint with the National Privacy Commission.</li>
        </ul>
        <p>
          To use these rights, contact us at{' '}
          <a href={`mailto:${PRIVACY_EMAIL}`} className="font-medium underline underline-offset-4">
            {PRIVACY_EMAIL}
          </a>
          . Guests may also contact the business they booked with.
        </p>
      </section>

      <section>
        <h2>10. Children</h2>
        <p>
          Kumpas accounts are for adults running a business. Bookings record how many children
          travel, not their names.
        </p>
      </section>

      <section>
        <h2>11. Changes to this policy</h2>
        <p>
          We will post changes on this page and update the date above. For significant changes, we
          will tell businesses using Kumpas by email.
        </p>
      </section>
    </LegalPage>
  );
}
