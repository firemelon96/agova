'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { cn } from '@/lib/utils';
import { HERO_FORM_MARKER, marketingButton } from './styles';

/** On phones, the request button at the foot of the screen once the hero's has scrolled away. */
export function PhoneBar() {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const form = document.querySelector(`[${HERO_FORM_MARKER}]`);
    if (!form) return;
    const observer = new IntersectionObserver((entries) => {
      // The latest: a busy browser reports several changes in one call, the oldest first.
      const entry = entries.at(-1);
      if (entry) setShown(!entry.isIntersecting && entry.boundingClientRect.top < 0);
    });
    observer.observe(form);
    return () => observer.disconnect();
  }, []);
  return (
    <div
      data-testid="phone-bar"
      className={cn(
        'sticky bottom-0 z-20 flex items-center justify-between gap-3 border-t bg-card px-5 py-2.5 md:hidden',
        // Its room is kept while hidden, so nothing moves when it appears.
        !shown && 'invisible',
      )}
    >
      <span className="leading-5 font-semibold">Free during the pilot</span>
      <Link href="/request-access" className={cn(marketingButton, 'px-4.5')}>
        Request free access
      </Link>
    </div>
  );
}
