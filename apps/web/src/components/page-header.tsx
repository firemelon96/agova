import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

/**
 * A signed-in page's title and what it is for (docs/design-system.md, Dashboard / page heading).
 * The organization's name is already in the sidebar and the breadcrumb, so pages name their
 * section instead.
 */
export function PageHeader({
  title,
  description,
  actions,
  actionsClassName,
}: {
  title: ReactNode;
  description?: ReactNode;
  /** Buttons for the page, such as "New booking", shown at the end of the title row. */
  actions?: ReactNode;
  /** Classes for the actions' box, such as `w-full sm:w-auto` for a full-width button on a phone. */
  actionsClassName?: string;
}) {
  return (
    <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
      <div className="grid min-w-0 gap-1">
        <h1 className="text-2xl font-semibold tracking-tight break-words">{title}</h1>
        {description && <p className="max-w-2xl text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className={cn('flex flex-wrap gap-2', actionsClassName)}>{actions}</div>}
    </header>
  );
}
