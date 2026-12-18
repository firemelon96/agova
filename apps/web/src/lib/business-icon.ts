import type { StoredImage } from '@agova/validation';
import type { Metadata } from 'next';

// A business's logo as the browser tab's icon (owner request, 2026-12-19): on its public pages
// and in the signed-in app while it is viewed. Without a logo the pages keep Kumpas's icon
// (app/icon.svg and app/apple-icon.png).

/** The tab and home-screen icons for a business's logo; undefined keeps Kumpas's. */
export function businessIcons(logo: StoredImage | null | undefined): Metadata['icons'] {
  if (!logo) return undefined;
  return { icon: [{ url: logo.url }], apple: [{ url: logo.url }] };
}
