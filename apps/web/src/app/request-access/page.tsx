import { ACCESS_REQUEST_NAME_MAX_LENGTH } from '@agova/validation';
import { SITE_WIDTH } from '@/components/marketing/styles';
import { getServerEnv } from '@/env';
import { contactHref, CONTACT_SUBJECT } from '@/lib/contact';
import { marketingMetadata } from '@/lib/site';
import { cn } from '@/lib/utils';
import { RequestAccessForm } from './request-access-form';

export const metadata = marketingMetadata({
  path: '/request-access',
  title: 'Request your pilot account | Kumpas',
  description:
    'Tell us about your business and we’ll create it on Kumpas. It takes about two minutes, and it is free during the Palawan pilot.',
});

const next = [
  {
    title: 'We create your business',
    body: 'We check your details and set up your business with the plan you picked.',
  },
  {
    title: 'You get an email',
    body: 'It has a link to sign in as the owner. Add your logo, trips and PayMongo account.',
  },
  {
    title: 'You take bookings',
    body: 'Share your booking page link, add the Book button to your site, or publish your new website.',
  },
];

/**
 * "Request access" (the Request access boards; owner decision, 2026-12-25): the form is emailed to
 * the Kumpas team, which sets each business up, and nothing is stored. The home page fills in
 * `?business=` and the plan buttons `?plan=`.
 */
export default async function RequestAccessPage({
  searchParams,
}: {
  searchParams: Promise<{ plan?: string | string[]; business?: string | string[] }>;
}) {
  const { plan, business } = await searchParams;
  const { CONTACT_EMAIL } = getServerEnv();
  return (
    <main
      className={cn(
        SITE_WIDTH,
        'grid items-start gap-9 pt-9 pb-12 text-base md:pt-16 md:pb-20 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] lg:gap-14',
      )}
    >
      <RequestAccessForm
        initialPlan={plan === 'website' ? 'WEBSITE' : 'BOOKING_PAGE'}
        initialBusinessName={
          typeof business === 'string'
            ? business.trim().slice(0, ACCESS_REQUEST_NAME_MAX_LENGTH)
            : ''
        }
        contactLink={contactHref(CONTACT_EMAIL, CONTACT_SUBJECT)}
      />
      <aside
        aria-labelledby="next-heading"
        className="grid gap-5.5 rounded-2xl bg-brand p-6 text-brand-foreground md:p-8 dark:border"
      >
        <h2 id="next-heading" className="font-display text-2xl font-bold">
          What happens next
        </h2>
        <ol className="grid gap-5.5">
          {next.map((step, i) => (
            <li key={step.title} className="flex gap-3.5">
              <span
                aria-hidden="true"
                className="flex size-8 shrink-0 items-center justify-center rounded-full bg-highlight font-bold text-highlight-foreground"
              >
                {i + 1}
              </span>
              <div className="min-w-0">
                <h3 className="font-semibold">{step.title}</h3>
                <p className="text-slate-300">{step.body}</p>
              </div>
            </li>
          ))}
        </ol>
      </aside>
    </main>
  );
}
