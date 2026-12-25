import Link from 'next/link';
import { cn } from '@/lib/utils';
import { marketingButton } from './styles';

/** A plan in the request form's address: /request-access?plan=website. */
export type PlanParam = 'booking-page' | 'website';

/** The button to the request form, with one plan already chosen. */
export function RequestAccess({
  plan,
  planName,
  className,
}: {
  plan: PlanParam;
  planName: string;
  className?: string;
}) {
  return (
    <Link
      href={`/request-access?plan=${plan}`}
      aria-label={`Request free access, ${planName} plan`}
      className={cn(marketingButton, className)}
    >
      Request free access
    </Link>
  );
}
