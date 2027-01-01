import { serviceIdSchema } from '@agova/validation';
import { businessShareCard, tripShareCard } from '@/lib/share-card';
import { shareCardPng } from '@/lib/share-card-image';
import { loadCatalog } from '../data';

// The picture of a shared link that has no photo (ADR-0006 decision 6): `?trip=<serviceId>` for a
// trip's link. Only what the page itself shows, so unpublished trips and businesses have none.

const notFound = () => new Response('No picture to share', { status: 404 });

export async function GET(
  request: Request,
  { params }: { params: Promise<{ slug: string }> },
): Promise<Response> {
  const { slug } = await params;
  const trip = new URL(request.url).searchParams.get('trip');
  if (trip !== null && !serviceIdSchema.safeParse(trip).success) return notFound();
  const catalog = await loadCatalog(slug);
  if (catalog.state === 'not-found') return notFound();
  if (catalog.state !== 'ok') return new Response('Not available right now', { status: 503 });
  const service = catalog.services.find(({ id }) => id === trip);
  if (trip !== null && !service) return notFound();
  const card = service
    ? tripShareCard(catalog.organization, service)
    : businessShareCard(catalog.organization);
  if (!card) return notFound();
  return new Response(await shareCardPng(card), {
    // An hour, as the photo's (the API's share-image): a changed name must show soon.
    headers: { 'content-type': 'image/png', 'cache-control': 'public, max-age=3600' },
  });
}
