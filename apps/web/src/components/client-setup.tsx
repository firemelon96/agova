'use client';

import { z } from 'zod';

// Zod speeds up validation with `new Function` when it may, and probes for that on first use.
// The Content Security Policy forbids eval, and browsers report the probe as a violation even
// though Zod handles the refusal. Turn it off (review L3); the forms are too small to notice.
z.config({ jitless: true });

/** Browser-side setup that must run once, before any form validates. Renders nothing. */
export function ClientSetup() {
  return null;
}
