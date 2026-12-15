import { Mail } from 'lucide-react';
import { TextLink } from '@/components/text-link';
import { buttonVariants } from '@/components/ui/button';
import { websiteRequestHref } from '@/lib/contact';
import { cn } from '@/lib/utils';

interface Props {
  /** CONTACT_EMAIL, the Kumpas team's inbox; undefined when it is not set. */
  contactEmail: string | undefined;
  business: { id: string; name: string };
  /** The owner and admins may ask; staff only read. */
  canRequest: boolean;
}

/**
 * How a business on "Booking page and widget" asks for a website (owner decision, 2026-12-15;
 * ADR-0017 decision 6): the Kumpas team switches plans, so the owner and admins email it. The
 * address shows as text too, for devices without a mail app.
 */
export function WebsiteRequest({ contactEmail, business, canRequest }: Props) {
  if (!canRequest) {
    return (
      <p className="text-sm text-muted-foreground" data-testid="website-request">
        The owner or an admin can ask the Kumpas team for the Website plan.
      </p>
    );
  }
  const href = websiteRequestHref(contactEmail, business);
  if (!href || !contactEmail) {
    return (
      <p className="text-sm text-muted-foreground" data-testid="website-request">
        Request a website: contact details coming soon.
      </p>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2" data-testid="website-request">
      <a href={href} className={cn(buttonVariants({ variant: 'outline' }))}>
        <Mail aria-hidden="true" />
        Request a website
      </a>
      <p className="text-sm break-all text-muted-foreground">
        Or write to <span className="font-medium text-foreground">{contactEmail}</span>.
      </p>
    </div>
  );
}

/** The card on the Booking page: what the Website plan adds, and how to ask for it. */
export function WebsitePlanCard({
  organizationId,
  ...request
}: Props & { organizationId: string }) {
  return (
    <section
      aria-labelledby="website-plan-heading"
      className="grid gap-3 rounded-lg border p-4"
      data-testid="website-plan-card"
    >
      <h2 id="website-plan-heading" className="text-base font-semibold">
        Want a website?
      </h2>
      <p className="text-sm text-muted-foreground">
        The Website plan adds a website for your business at your booking page&apos;s address: your
        story, your trips with their booking buttons, guest quotes and common questions. Your plan
        now is Booking page and widget. The Kumpas team moves you; nothing is charged during the
        pilot.
      </p>
      <WebsiteRequest {...request} />
      <p className="text-sm">
        <TextLink href={`/o/${organizationId}/website`}>See the website editor</TextLink>
        <span className="text-muted-foreground">
          {' '}
          and any draft you saved. It unlocks on the Website plan.
        </span>
      </p>
    </section>
  );
}
