/** The guest's own page for a booking (ADR-0004 slice 2): the link they keep. */
export function bookingLinkPath(slug: string, reference: string, token: string): string {
  return `/b/${encodeURIComponent(slug)}/bookings/${encodeURIComponent(reference)}?${new URLSearchParams({ t: token })}`;
}
