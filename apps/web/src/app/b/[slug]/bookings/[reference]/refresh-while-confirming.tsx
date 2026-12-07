'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

/** How often, and for how long, the page asks again while PayMongo's confirmation is on its way. */
const EVERY_MS = 10_000;
const FOR_MS = 3 * 60_000;

/**
 * Reloads the booking's data every few seconds for a while: a guest back from PayMongo usually
 * arrives before PayMongo's confirmation does (ADR-0005). The server page decides what shows.
 */
export function RefreshWhileConfirming() {
  const router = useRouter();
  useEffect(() => {
    const started = Date.now();
    const timer = setInterval(() => {
      if (Date.now() - started > FOR_MS) {
        clearInterval(timer);
        return;
      }
      // A hidden tab waits: no reads for a page nobody is looking at.
      if (!document.hidden) router.refresh();
    }, EVERY_MS);
    // Back in view (for example after switching to the GCash app and back): ask at once.
    const onVisible = () => {
      if (!document.hidden && Date.now() - started <= FOR_MS) router.refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [router]);
  return null;
}
