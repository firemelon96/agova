import { publicBase, type PublicChannel } from './public-paths';

/** The guest's own page for a booking (ADR-0004 slice 2): the link they keep. */
export function bookingLinkPath(
  slug: string,
  reference: string,
  token: string,
  channel: PublicChannel = 'page',
  ownDomain = false,
): string {
  return `${publicBase(slug, channel, ownDomain)}/bookings/${encodeURIComponent(reference)}?${new URLSearchParams({ t: token })}`;
}
