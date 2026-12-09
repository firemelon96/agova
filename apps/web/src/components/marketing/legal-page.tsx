import type { ReactNode } from 'react';
import { Notice } from '@/components/notice';

/** Shown in place of facts the owner has not confirmed yet (owner decision, 2026-12-09). */
export const TBC = '[to be confirmed]';

/**
 * A legal document page (privacy policy, terms). Both are drafts until the owner has them
 * reviewed and sets an effective date: the notice says so on every page (owner decision,
 * 2026-12-09).
 */
export function LegalPage({
  title,
  intro,
  children,
}: {
  title: string;
  intro: ReactNode;
  children: ReactNode;
}) {
  return (
    <main className="mx-auto grid w-full max-w-3xl gap-8 px-4 py-12 sm:px-6 sm:py-16">
      <header className="grid gap-4">
        <h1 className="font-display text-4xl font-bold tracking-tight sm:text-5xl">{title}</h1>
        <p className="text-sm text-muted-foreground">Last updated: {TBC}</p>
        <div data-testid="legal-draft">
          <Notice tone="info">
            Draft, not yet in effect. This document is being reviewed and will change before Kumpas
            is generally available. Details marked {TBC} are not settled yet.
          </Notice>
        </div>
        <p className="text-base text-muted-foreground">{intro}</p>
      </header>
      <div className="grid gap-8 text-sm leading-relaxed [&_h2]:text-xl [&_h2]:font-semibold [&_h2]:tracking-tight [&_h2]:text-foreground [&_li]:ml-5 [&_li]:list-disc [&_section]:grid [&_section]:gap-3 [&_ul]:grid [&_ul]:gap-1.5">
        {children}
      </div>
    </main>
  );
}
