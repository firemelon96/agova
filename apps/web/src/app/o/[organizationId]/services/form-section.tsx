import type { ReactNode } from 'react';

/** A titled block of the page layout; in the drawer, a heading over its fields. */
export function FormSection({
  layout,
  id,
  title,
  description,
  children,
}: {
  layout: 'stack' | 'page';
  id: string;
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      className={
        layout === 'page'
          ? 'grid min-w-0 gap-5 rounded-xl border bg-card p-4 text-card-foreground sm:p-6'
          : 'grid min-w-0 gap-4'
      }
    >
      <div className="grid gap-1">
        <h2
          id={id}
          className={layout === 'page' ? 'text-base font-semibold' : 'text-sm font-semibold'}
        >
          {title}
        </h2>
        {description && <p className="text-sm text-muted-foreground">{description}</p>}
      </div>
      {children}
    </section>
  );
}
