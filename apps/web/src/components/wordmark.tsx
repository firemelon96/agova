import { cn } from '@/lib/utils';

/** The AGOVA text logo: Space Grotesk with a cyan accent mark. */
export function Wordmark({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 font-display text-lg font-bold tracking-tight',
        className,
      )}
    >
      Kumpas
      <span aria-hidden="true" className="size-1.5 rounded-full bg-highlight" />
    </span>
  );
}
