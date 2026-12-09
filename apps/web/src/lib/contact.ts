/**
 * The marketing pages' contact link (owner decision, 2026-12-09): a plain `mailto:` link to
 * CONTACT_EMAIL, with a subject. No form, nothing stored. Null when no address is set: the
 * pages then say contact details are coming soon.
 */
export function contactHref(email: string | undefined, subject: string): string | null {
  if (!email) return null;
  return `mailto:${email}?subject=${encodeURIComponent(subject)}`;
}

export const REQUEST_ACCESS_SUBJECT = 'Request access to Kumpas';
export const CONTACT_SUBJECT = 'Question about Kumpas';
