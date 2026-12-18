import { ChevronDown } from 'lucide-react';
import type { ReactNode } from 'react';

export interface FaqItem {
  question: string;
  answer: ReactNode;
}

/** Questions and answers as native disclosure widgets: keyboard-friendly, no script. */
export function Faq({ items, firstOpen = false }: { items: FaqItem[]; firstOpen?: boolean }) {
  return (
    <div className="divide-y rounded-lg border bg-card">
      {items.map((item, index) => (
        <details key={item.question} open={firstOpen && index === 0} className="group px-5 py-4">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-4 rounded-sm font-medium focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none [&::-webkit-details-marker]:hidden">
            {item.question}
            <ChevronDown
              aria-hidden="true"
              className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180"
            />
          </summary>
          <div className="mt-3 text-sm text-muted-foreground">{item.answer}</div>
        </details>
      ))}
    </div>
  );
}
