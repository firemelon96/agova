import { Check } from 'lucide-react';
import Link from 'next/link';
import type { GuestBookingStep } from '@/lib/guest-booking';
import { cn } from '@/lib/utils';

/**
 * Where the guest is in booking, as the "Book a trip" design shows it: the steps done have a tick
 * (the first links back to the dates), the current one is marked. It fits its own width: on a
 * phone the numbers and the current step's name, in the widget's window every name, and on a
 * wide page the line under each too. `compact` (the widget) never shows those lines.
 */
export function BookingSteps({
  steps,
  current,
  backHref,
  compact,
  finished = false,
}: {
  steps: GuestBookingStep[];
  current: number;
  /** Where the first step leads: the trip's dates. Without it, the step is plain text. */
  backHref?: string;
  compact: boolean;
  /** The current step is done too (a confirmed booking): it has a tick. */
  finished?: boolean;
}) {
  return (
    <nav
      aria-label="Booking steps"
      className="@container rounded-xl border bg-card px-3 py-2.5 @2xl:px-5 @2xl:py-4"
      data-testid="booking-steps"
    >
      <ol className="flex items-center">
        {steps.map((step, i) => {
          const here = i === current;
          const done = i < current || (finished && here);
          const last = i === steps.length - 1;
          const state = here ? 'current step' : done ? 'completed' : 'not started';
          const label =
            done && i === 0 && backHref ? (
              <Link href={backHref} className="underline-offset-4 hover:underline">
                {step.label}
              </Link>
            ) : (
              step.label
            );
          return (
            <li
              key={step.label}
              aria-current={here ? 'step' : undefined}
              className={cn(
                'flex min-w-0 items-center',
                last ? 'flex-none' : here ? 'flex-auto @md:flex-1' : 'flex-1',
              )}
            >
              <span
                className={cn(
                  'flex items-center gap-1.5 @2xl:gap-2.5',
                  // On a phone the current step's name never shrinks: the lines beside it do.
                  here ? 'flex-none @md:min-w-0 @md:flex-initial' : 'min-w-0',
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    'grid size-6 flex-none place-items-center rounded-full text-xs font-semibold @2xl:size-8 @2xl:text-sm',
                    done && 'bg-primary text-primary-foreground',
                    here && !done && 'border-2 border-primary bg-accent text-foreground',
                    !done && !here && 'border bg-background text-muted-foreground',
                  )}
                >
                  {done ? <Check className="size-3.5 @2xl:size-4" /> : i + 1}
                </span>
                {/* Narrow: only the current step's name shows; the others stay for screen readers. */}
                <span className={cn('min-w-0', here ? 'grid' : 'sr-only @md:not-sr-only @md:grid')}>
                  <span
                    className={cn(
                      'text-xs @md:truncate @2xl:text-sm',
                      here ? 'whitespace-nowrap' : 'truncate',
                      done || here ? 'font-semibold' : 'font-medium text-muted-foreground',
                    )}
                  >
                    {label}
                    <span className="sr-only">, {state}</span>
                  </span>
                  {!compact && (
                    <span className="hidden truncate text-xs text-muted-foreground @2xl:block">
                      {step.detail}
                    </span>
                  )}
                </span>
              </span>
              {!last && (
                <span
                  aria-hidden="true"
                  className={cn(
                    'mx-2 h-0.5 min-w-3 flex-1 rounded-full @2xl:mx-3',
                    done ? 'bg-primary' : 'bg-border',
                  )}
                />
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
