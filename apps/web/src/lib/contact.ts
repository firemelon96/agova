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

/** Business names in a request's subject stay this short; the id names the business anyway. */
const REQUEST_NAME_MAX_LENGTH = 80;

/**
 * "Request a website" (owner decision, 2026-12-15; ADR-0017): the Kumpas team still switches
 * plans, so owners and admins on "Booking page and widget" email CONTACT_EMAIL. The subject and
 * body name the business and its id, for `org-set-plan`. No form, nothing stored. Null without
 * an address.
 */
export function websiteRequestHref(
  email: string | undefined,
  business: { id: string; name: string },
): string | null {
  if (!email) return null;
  const name =
    Array.from(business.name.replace(/[\p{Cc}\p{Cf}\u2028\u2029\s]+/gu, ' ').trim())
      .slice(0, REQUEST_NAME_MAX_LENGTH)
      .join('')
      .trim() || 'My business';
  const subject = `Website plan request: ${name} (${business.id})`;
  const body = [
    `Please move ${name} to the Website plan.`,
    '',
    `Business ID: ${business.id}`,
    '',
  ].join('\r\n');
  return `mailto:${email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}
