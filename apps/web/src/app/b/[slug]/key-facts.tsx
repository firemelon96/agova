import { Check } from 'lucide-react';

/** A trip's short facts, ticked (ADR-0014 decision 10). Takes its colours from around it. */
export function KeyFacts({ facts }: { facts: readonly string[] }) {
  return (
    <ul className="grid w-full gap-x-6 gap-y-2.5 sm:grid-cols-2" data-testid="key-facts">
      {facts.map((fact, index) => (
        <li key={index} className="flex min-w-0 items-start gap-2.5">
          <Check aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
          <span className="min-w-0 break-words">{fact}</span>
        </li>
      ))}
    </ul>
  );
}
