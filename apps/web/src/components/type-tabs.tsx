import type { ServiceKind } from '@agova/validation';
import Link from 'next/link';
import { ServiceTypeIcon } from '@/components/service-type-badge';
import { cn } from '@/lib/utils';

export interface TypeTab {
  /** `all`, or the type's slug. */
  key: string;
  label: string;
  href: string;
  current: boolean;
  /** The type's icon; none on All. */
  kind?: ServiceKind;
  /** How many there are; left out when not known. */
  count?: number;
}

/**
 * The type tabs of Services and Bookings (Services by type boards): pill links, dark when
 * current. Callers show them only when the business has more than one type.
 */
export function TypeTabs({
  label,
  tabs,
  testId = 'type-tabs',
}: {
  /** What the tabs choose, for screen readers: "Service type". */
  label: string;
  tabs: readonly TypeTab[];
  testId?: string;
}) {
  return (
    <nav aria-label={label} className="flex flex-wrap gap-2" data-testid={testId}>
      {tabs.map((tab) => (
        <Link
          key={tab.key}
          href={tab.href}
          scroll={false}
          aria-current={tab.current ? 'page' : undefined}
          className={cn(
            'inline-flex h-9 items-center gap-1.5 rounded-full border px-3 text-sm font-medium focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none',
            tab.current
              ? 'border-foreground bg-foreground text-background'
              : 'bg-card text-foreground hover:bg-accent',
          )}
        >
          {tab.kind && <ServiceTypeIcon kind={tab.kind} />}
          {tab.label}
          {tab.count !== undefined && <span className="text-xs opacity-75">{tab.count}</span>}
        </Link>
      ))}
    </nav>
  );
}
