import Link from 'next/link';
import { cn } from '@/lib/utils';

/** Day | Month on the bookings page; each link keeps the date or month being looked at. */
export function ViewToggle({
  current,
  dayHref,
  monthHref,
}: {
  current: 'day' | 'month';
  dayHref: string;
  monthHref: string;
}) {
  const item = (view: 'day' | 'month', href: string, label: string) => (
    <Link
      href={href}
      aria-current={current === view ? 'page' : undefined}
      data-testid={`bookings-view-${view}`}
      className={cn(
        'rounded-md px-3 py-1.5 text-sm font-medium transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none',
        current === view
          ? 'bg-background text-foreground shadow-xs'
          : 'text-muted-foreground hover:text-foreground',
      )}
    >
      {label}
    </Link>
  );
  return (
    <nav aria-label="Bookings view" className="inline-flex w-fit gap-1 rounded-lg bg-muted p-1">
      {item('day', dayHref, 'Day')}
      {item('month', monthHref, 'Month')}
    </nav>
  );
}
