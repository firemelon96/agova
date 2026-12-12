import type { PublicService } from '@agova/validation';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { formatTourDuration, tourTypeLabel } from '@/lib/services';
import { BookingPolicies, BusinessContact } from './business-details';
import { loadCatalog } from './data';
import { notBookableMessage, PriceList } from './price-list';

interface Props {
  params: Promise<{ slug: string }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const catalog = await loadCatalog((await params).slug);
  if (catalog.state !== 'ok') return { title: 'Book online' };
  const { name, profile } = catalog.organization;
  const title = `Book with ${name}`;
  // Shown when the page's link is shared (ADR-0006 decision 6).
  const description = (profile.slogan || profile.description || `Book a trip with ${name}.`)
    .replace(/\s+/g, ' ')
    .slice(0, 200);
  return {
    title,
    description,
    openGraph: { type: 'website', title, description, siteName: name },
    twitter: { card: 'summary', title, description },
  };
}

/** The business's trips open for booking (ADR-0004 slice 2). */
export default async function PublicCatalogPage({ params }: Props) {
  const { slug } = await params;
  const catalog = await loadCatalog(slug);
  // The layout handles not found and unavailable.
  if (catalog.state !== 'ok') return null;
  const { organization, services } = catalog;

  return (
    <div className="grid gap-8">
      {organization.profile.description && (
        <p className="break-words whitespace-pre-line" data-testid="business-description">
          {organization.profile.description}
        </p>
      )}
      {services.length === 0 ? (
        <p className="text-muted-foreground">
          {organization.name} has no trips open for online booking yet.
        </p>
      ) : (
        <section aria-labelledby="trips-heading" className="grid gap-4">
          <h2 id="trips-heading" className="text-lg font-semibold">
            Trips
          </h2>
          <ul className="grid gap-4">
            {services.map((service) => (
              <li key={service.id}>
                <ServiceCard
                  slug={slug}
                  service={service}
                  currency={organization.currency}
                  businessName={organization.name}
                />
              </li>
            ))}
          </ul>
        </section>
      )}
      <BookingPolicies profile={organization.profile} />
      <BusinessContact businessName={organization.name} profile={organization.profile} />
    </div>
  );
}

function ServiceCard({
  slug,
  service,
  currency,
  businessName,
}: {
  slug: string;
  service: PublicService;
  currency: string;
  businessName: string;
}) {
  const onRequest = service.confirmationMode === 'ON_REQUEST';
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2 text-lg break-words">
          {service.name}
          {onRequest && <Badge variant="secondary">On request</Badge>}
        </CardTitle>
        <CardDescription>
          {tourTypeLabel(service.tourType)} · {formatTourDuration(service)}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        {service.description && (
          <p className="text-sm break-words whitespace-pre-line">{service.description}</p>
        )}
        <PriceList service={service} currency={currency} />
        {!service.bookableOnline ? (
          <p className="text-sm">{notBookableMessage(service, businessName)}</p>
        ) : (
          <div>
            <Button asChild>
              <Link href={`/b/${slug}/services/${service.id}`}>
                See dates and {onRequest ? 'request' : 'book'}
              </Link>
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
