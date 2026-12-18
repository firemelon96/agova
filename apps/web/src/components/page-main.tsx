import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

/**
 * A signed-in page's `<main>` (owner rule, 2026-12-18): centred, 1200 px at most, the same on
 * every page of the operator app whether the sidebar is open or collapsed (the Overview's width,
 * Current app board "Main"). Pages narrow their own content inside it where a board does.
 */
export function PageMain({ className, ...props }: ComponentProps<'main'>) {
  return (
    <main
      className={cn(
        'mx-auto grid w-full max-w-[1200px] grid-cols-[minmax(0,1fr)] content-start gap-6 px-4 pt-8 pb-12 sm:px-6',
        className,
      )}
      {...props}
    />
  );
}
