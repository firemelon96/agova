import { ChevronDown } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

export interface FaqItem {
  question: string;
  answer: ReactNode;
}

/**
 * Questions and answers as native disclosure widgets: keyboard-friendly, no script, and the
 * answers are in the page even when closed. `plain` is the home page's: larger, without the card.
 */
export function Faq({
  items,
  firstOpen = false,
  plain = false,
}: {
  items: FaqItem[];
  firstOpen?: boolean;
  plain?: boolean;
}) {
  return (
    <div className={plain ? 'border-b' : 'divide-y rounded-lg border bg-card'}>
      {items.map((item, index) => (
        <details
          key={item.question}
          open={firstOpen && index === 0}
          className={cn('group', plain ? 'border-t py-4' : 'px-5 py-4')}
        >
          <summary
            className={cn(
              'flex cursor-pointer list-none items-center justify-between gap-4 rounded-sm focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none [&::-webkit-details-marker]:hidden',
              plain ? 'text-lg font-semibold' : 'font-medium',
            )}
          >
            {item.question}
            <ChevronDown
              aria-hidden="true"
              className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180"
            />
          </summary>
          <div
            className={cn(
              'text-muted-foreground',
              plain ? 'mt-3 max-w-[640px] text-base' : 'mt-3 text-sm',
            )}
          >
            {item.answer}
          </div>
        </details>
      ))}
    </div>
  );
}
