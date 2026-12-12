import type { OrganizationProfile } from '@agova/validation';

// Showing a business's public page settings to guests (owner decision, 2026-12-08; ADR-0012).
// The API checked and stored every link; these check again before anything becomes a link, and
// name each link's site so guests see where it goes (security review).

/** The link as an https URL, or null: anything else is never shown as a link. */
export function safeHttpsUrl(value: string | null): URL | null {
  if (!value) return null;
  let url: URL;
  try {
    // Not URL.parse: it needs Chrome 126 or Safari 18.
    url = new URL(value);
  } catch {
    return null;
  }
  return url.protocol === 'https:' && url.username === '' && url.password === '' ? url : null;
}

/** The site a link goes to, as guests would recognise it: "facebook.com", "islandtours.ph". */
export function linkSite(url: URL): string {
  return url.hostname.replace(/^www\./, '');
}

/**
 * A mailto: link, only for a plain address: nothing that could add recipients or text
 * (?, &, %, spaces), whatever the stored value (security review, 2026-12-08).
 */
export function mailtoHref(email: string): string | null {
  return /^[^\s?&%#:/\\@]+@[^\s?&%#:/\\@]+\.[^\s?&%#:/\\@]+$/.test(email)
    ? `mailto:${email}`
    : null;
}

/** A tel: link that dials the number: digits and a leading + only. */
export function telHref(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  return `tel:${phone.trim().startsWith('+') ? '+' : ''}${digits}`;
}

/**
 * A WhatsApp chat link, only for a number in international form (+63…): wa.me needs the country
 * code, and guessing it from a local number could open a chat with someone else.
 */
export function whatsappHref(phone: string): string | null {
  return phone.trim().startsWith('+') ? `https://wa.me/${phone.replace(/\D/g, '')}` : null;
}

const CONTACT_FIELDS = [
  'contactPhone',
  'contactEmail',
  'whatsappPhone',
  'viberPhone',
  'address',
  'mapsUrl',
  'websiteUrl',
  'facebookUrl',
  'instagramUrl',
] as const satisfies readonly (keyof OrganizationProfile)[];

/** Whether the business gave any contact details, location or links. */
export function hasContactDetails(profile: OrganizationProfile): boolean {
  return CONTACT_FIELDS.some((field) => profile[field] !== null);
}

/** Whether the business wrote a cancellation policy or what to bring. */
export function hasPolicies(profile: OrganizationProfile): boolean {
  return profile.cancellationPolicy !== null || profile.whatToBring !== null;
}
