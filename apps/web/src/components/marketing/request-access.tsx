import { Mail } from 'lucide-react';
import { buttonVariants } from '@/components/ui/button';
import { getServerEnv } from '@/env';
import { contactHref, REQUEST_ACCESS_SUBJECT } from '@/lib/contact';
import { cn } from '@/lib/utils';

/**
 * "Request access" (owner decision, 2026-12-09): sign-up is invite-only, so businesses email
 * AGOVA, which sets them up. A plain mailto link to CONTACT_EMAIL; without one, a note that
 * contact details are coming soon.
 */
export function RequestAccess({
  variant = 'default',
  className,
}: {
  variant?: 'default' | 'outline' | 'secondary';
  className?: string;
}) {
  const href = contactHref(getServerEnv().CONTACT_EMAIL, REQUEST_ACCESS_SUBJECT);
  if (!href) {
    return (
      <span
        className={cn('inline-flex h-10 items-center text-sm text-muted-foreground', className)}
        data-testid="contact-soon"
      >
        Request access: contact details coming soon
      </span>
    );
  }
  return (
    <a href={href} className={cn(buttonVariants({ variant, size: 'lg' }), className)}>
      <Mail aria-hidden="true" />
      Request access
    </a>
  );
}
