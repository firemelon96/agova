import { SCHEDULE_AHEAD_MAX_DAYS, serviceIdSchema } from '@agova/validation';
import { Clock, IdCard, MapPin } from 'lucide-react';
import { notFound } from 'next/navigation';
import { Notice } from '@/components/notice';
import { getServerEnv } from '@/env';
import { addDays, todayIn } from '@/lib/departures';
import { publicBase, type PublicChannel } from '@/lib/public-paths';
import { publicRentalLine, rentalPrices, shortestRentalLine } from '@/lib/public-rental';
import { openingHoursLabel } from '@/lib/service-list';
import { cn } from '@/lib/utils';
import { BackLink } from '../../../back-link';
import { loadCatalog } from '../../../data';
import { notBookableMessage } from '../../../price-list';
import { RentalPicker } from './rental-picker';
import { TripPhotos } from './trip-photos';

export async function findRental(slug: string, serviceId: string) {
  const catalog = await loadCatalog(slug);
  if (catalog.state !== 'ok' || !serviceIdSchema.safeParse(serviceId).success) return null;
  const service = catalog.rentals.find((r) => r.id === serviceId);
  return service ? { catalog, service } : null;
}

/**
 * One rental, on the hosted page or in the widget (ADR-0021; RentalGuest board): what it is, then
 * when and how many. On a wide screen the choices sit beside the details, as a transfer's prices do.
 */
export async function RentalView({
  slug,
  serviceId,
  channel,
}: {
  slug: string;
  serviceId: string;
  channel: PublicChannel;
}) {
  const found = await findRental(slug, serviceId);
  if (!found) notFound();
  const { catalog, service: rental } = found;
  const { organization } = catalog;
  const today = todayIn(organization.timezone);
  const last = addDays(today, SCHEDULE_AHEAD_MAX_DAYS);
  const home = publicBase(slug, channel);
  // The widget shows only what booking needs, in one column, as for a trip (ADR-0006).
  const wide = channel === 'page';
  const fact = 'flex items-start gap-3';
  const icon = 'mt-0.5 size-5 shrink-0 text-primary';

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6">
      <div className="grid gap-3">
        {wide && <BackLink href={`${home}#trips`}>Everything to book</BackLink>}
        <section aria-labelledby="service-heading" className="grid gap-1">
          <h2
            id="service-heading"
            className={cn(
              'text-xl font-semibold tracking-tight break-words',
              wide && 'lg:text-3xl',
            )}
          >
            {rental.name}
          </h2>
          <p className="text-sm text-muted-foreground">{publicRentalLine(rental)}</p>
        </section>
      </div>
      {wide && (
        <TripPhotos
          name={rental.name}
          photos={rental.photos}
          mediaOrigin={getServerEnv().MEDIA_PUBLIC_URL}
          wide
        />
      )}
      <div
        className={cn(
          'grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6',
          wide && 'lg:grid-cols-[minmax(0,1fr)_24rem] lg:items-start lg:gap-x-10',
        )}
      >
        <div className="grid min-w-0 gap-6">
          <div className="grid gap-1.5 text-sm">
            <p data-testid="rental-prices">
              {rentalPrices(rental, organization.currency).map((price, i) => (
                <span key={price.unit}>
                  {i > 0 && ' · '}
                  <span className="font-semibold">{price.amount}</span> {price.unit}
                </span>
              ))}
            </p>
            {rental.depositPercent !== null && (
              <p className="text-muted-foreground" data-testid="deposit">
                Deposit {rental.depositPercent}% paid online when you book.
              </p>
            )}
          </div>
          {wide && rental.description && (
            <p className="text-sm break-words whitespace-pre-line lg:text-base">
              {rental.description}
            </p>
          )}
          <ul
            aria-label="Good to know"
            className="grid gap-3 rounded-xl border bg-card p-4 text-sm text-card-foreground"
          >
            <li className={fact}>
              <MapPin aria-hidden="true" className={icon} />
              <span className="min-w-0 break-words">
                <span className="font-medium">Pick up and return: </span>
                {rental.place}
              </span>
            </li>
            <li className={fact}>
              <Clock aria-hidden="true" className={icon} />
              <span>
                Open {openingHoursLabel(rental)}. {shortestRentalLine(rental)}
              </span>
            </li>
            {rental.heldAtPickup && (
              <li className={fact} data-testid="held-at-pickup">
                <IdCard aria-hidden="true" className={icon} />
                <span className="min-w-0 break-words">
                  <span className="font-medium">Held at pick-up: </span>
                  {rental.heldAtPickup}
                </span>
              </li>
            )}
          </ul>
        </div>
        {rental.bookableOnline ? (
          <RentalPicker
            slug={slug}
            businessName={organization.name}
            currency={organization.currency}
            rental={rental}
            today={today}
            last={last}
            home={home}
          />
        ) : (
          <Notice tone="info">{notBookableMessage({ kind: 'RENTAL' }, organization.name)}</Notice>
        )}
      </div>
    </div>
  );
}
