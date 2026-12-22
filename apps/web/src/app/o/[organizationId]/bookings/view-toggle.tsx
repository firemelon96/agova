import Link from 'next/link';
import { cn } from '@/lib/utils';

export type BookingsView = 'month' | 'week' | 'list';

/**
 * Month | Week | List on the bookings page; each link keeps the dates and filters. Full width on a
 * phone, as on the phone boards.
 */
export function ViewToggle({
  current,
  monthHref,
  weekHref,
  listHref,
}: {
  current: BookingsView;
  monthHref: string;
  weekHref: string;
  listHref: string;
}) {
  const item = (view: BookingsView, href: string, label: string) => (
    <Link
      href={href}
      aria-current={current === view ? 'page' : undefined}
      data-testid={`bookings-view-${view}`}
      className={cn(
        'inline-flex h-9 flex-1 items-center justify-center rounded-md px-3 text-sm font-medium transition-colors sm:h-[30px] sm:flex-none sm:text-[13px] focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none',
        current === view
          ? 'bg-background text-foreground shadow-xs'
          : 'text-muted-foreground hover:text-foreground',
      )}
    >
      {label}
    </Link>
  );
  return (
    <nav
      aria-label="Bookings view"
      className="flex w-full gap-0.5 rounded-lg bg-muted p-[3px] sm:inline-flex sm:w-fit"
    >
      {item('month', monthHref, 'Month')}
      {item('week', weekHref, 'Week')}
      {item('list', listHref, 'List')}
    </nav>
  );
}
