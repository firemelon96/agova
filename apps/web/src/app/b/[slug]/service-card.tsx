import type { PublicService } from '@agova/validation';
import Link from 'next/link';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { formatTourDuration, tourTypeLabel } from '@/lib/services';
import { notBookableMessage, PriceList } from './price-list';

/** A published trip on the business's page or website, with its prices and booking link. */
export function ServiceCard({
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
