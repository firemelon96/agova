import { SCHEDULE_AHEAD_MAX_DAYS, serviceIdSchema, type PublicStay } from '@agova/validation';
import { BedDouble, Check } from 'lucide-react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import { getServerEnv } from '@/env';
import { bedroomLine, shortMoney } from '@/lib/accommodation';
import { addDays, todayIn } from '@/lib/departures';
import { publicBase, type PublicChannel } from '@/lib/public-paths';
import {
  amenityGroups,
  guestHouseRules,
  isHouse,
  stayFacts,
  stayNoun,
  stayPriceNotes,
} from '@/lib/public-stay';
import { cn } from '@/lib/utils';
import { BackLink } from '../../../back-link';
import { loadCatalog } from '../../../data';
import { notBookableMessage } from '../../../price-list';
import { StayPicker } from './stay-picker';
import { TripPhotos } from './trip-photos';

export async function findStay(slug: string, serviceId: string) {
  const catalog = await loadCatalog(slug);
  if (catalog.state !== 'ok' || !serviceIdSchema.safeParse(serviceId).success) return null;
  const service = catalog.accommodation.find((s) => s.id === serviceId);
  return service ? { catalog, service } : null;
}

/**
 * One room type or an entire house, on the hosted page or in the widget (ADR-0022; boards
 * StayWebsite, StayPhone, HouseWebsite and HousePhone): what it is, then which nights.
 */
export async function StayView({
  slug,
  serviceId,
  channel,
}: {
  slug: string;
  serviceId: string;
  channel: PublicChannel;
}) {
  const found = await findStay(slug, serviceId);
  if (!found) notFound();
  const { catalog, service: stay } = found;
  const { organization } = catalog;
  const today = todayIn(organization.timezone);
  const home = publicBase(slug, channel);
  // The widget shows only what booking needs, in one column, as for a trip (ADR-0006).
  const wide = channel === 'page';
  const house = isHouse(stay);
  const other = catalog.accommodation.find((s) => s.id !== stay.id && s.bookableOnline) ?? null;

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6">
      <div className="grid gap-3">
        {wide && (
          <BackLink href={`${home}#accommodation`}>
            {catalog.accommodation.some(isHouse) ? 'All places to stay' : 'All rooms'}
          </BackLink>
        )}
        <section aria-labelledby="service-heading" className="grid gap-2">
          <h2
            id="service-heading"
            className={cn(
              'text-xl font-semibold tracking-tight break-words',
              wide && 'lg:text-3xl',
            )}
          >
            {stay.name}
          </h2>
          <ul
            aria-label="Good to know"
            className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted-foreground"
          >
            {stayFacts(stay).map((fact) => (
              <li key={fact}>{fact}</li>
            ))}
          </ul>
        </section>
      </div>
      {wide && (
        <TripPhotos
          name={stay.name}
          photos={stay.photos}
          mediaOrigin={getServerEnv().MEDIA_PUBLIC_URL}
          wide
        />
      )}
      <div className="grid gap-2">
        <p data-testid="stay-price">
          <span className="text-2xl font-bold tracking-tight">
            {shortMoney(stay.nightlyPrice, organization.currency)}
          </span>{' '}
          a night
        </p>
        <div className="grid gap-0.5 text-sm text-muted-foreground">
          {stayPriceNotes(stay, organization.currency).map((note) => (
            <p key={note}>{note}</p>
          ))}
        </div>
        {wide && house && stay.bookableOnline && (
          <Button asChild className="mt-1 justify-self-start">
            <a href="#nights">Choose your nights</a>
          </Button>
        )}
      </div>
      {wide && stay.description && (
        <p className="max-w-3xl text-sm break-words whitespace-pre-line lg:text-base">
          {stay.description}
        </p>
      )}
      {wide && <StayDetails stay={stay} home={home} />}
      <p className="text-sm break-words">
        <span className="font-medium">Address: </span>
        <span className="text-muted-foreground">{stay.place}</span>
        {wide && stay.house && (
          <>
            {' '}
            This {stayNoun(stay)} is part of{' '}
            <Link
              href={`${home}/services/${stay.house.id}`}
              className="font-medium text-primary underline"
            >
              {stay.house.name}
            </Link>
            , which you can also book whole.
          </>
        )}
      </p>
      {stay.bookableOnline ? (
        <StayPicker
          slug={slug}
          businessName={organization.name}
          currency={organization.currency}
          stay={stay}
          other={other}
          today={today}
          last={addDays(today, SCHEDULE_AHEAD_MAX_DAYS)}
          home={home}
          wide={wide}
        />
      ) : (
        <Notice tone="info">
          {notBookableMessage({ kind: 'ACCOMMODATION' }, organization.name)}
        </Notice>
      )}
    </div>
  );
}

/** Where guests sleep, what there is and the rules (HouseWebsite board); only what was said. */
function StayDetails({ stay, home }: { stay: PublicStay; home: string }) {
  const { bedrooms, houseRules } = stay.details;
  const amenities = amenityGroups(stay.details);
  const rules = guestHouseRules(houseRules);
  const heading = 'text-lg font-semibold tracking-tight';
  return (
    <>
      {(bedrooms.length > 0 || stay.rooms.length > 0) && (
        <section aria-labelledby="sleep-heading" className="grid gap-3">
          <h3 id="sleep-heading" className={heading}>
            Where you sleep
          </h3>
          {bedrooms.length > 0 && (
            <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {bedrooms.map((bedroom, i) => (
                <li
                  key={i}
                  className="flex items-start gap-3 rounded-xl border bg-card p-4 text-sm text-card-foreground"
                >
                  <BedDouble aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-primary" />
                  <span className="grid">
                    <span className="font-medium">
                      {bedrooms.length === 1 ? 'Beds' : `Bedroom ${i + 1}`}
                    </span>
                    <span className="text-muted-foreground">
                      {bedroomLine(bedroom).replace(' · ', ', ')}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          )}
          {stay.rooms.length > 0 && (
            <p className="text-sm break-words" data-testid="house-rooms">
              Smaller group? You can also book one of these bedrooms on its own:{' '}
              {stay.rooms.map((room, i) => (
                <span key={room.id}>
                  {i > 0 && ', '}
                  <Link
                    href={`${home}/services/${room.id}`}
                    className="font-medium text-primary underline"
                  >
                    {room.name}
                  </Link>
                </span>
              ))}
              .
            </p>
          )}
        </section>
      )}
      {amenities.length > 0 && (
        <section aria-labelledby="amenities-heading" className="grid gap-3">
          <h3 id="amenities-heading" className={heading}>
            What the {stayNoun(stay)} has
          </h3>
          <div className="grid gap-x-8 gap-y-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
            {amenities.map((group) => (
              <div key={group.label} className="grid content-start gap-1.5">
                <h4 className="font-medium">{group.label}</h4>
                <ul className="grid gap-1.5">
                  {group.items.map((item) => (
                    <li key={item} className="flex items-start gap-2 text-muted-foreground">
                      <Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary" />
                      <span className="min-w-0 break-words">{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </section>
      )}
      {rules.length > 0 && (
        <section aria-labelledby="rules-heading" className="grid gap-3">
          <h3 id="rules-heading" className={heading}>
            House rules
          </h3>
          <ul className="grid gap-x-8 gap-y-1.5 text-sm sm:grid-cols-2">
            {rules.map((rule, i) => (
              <li key={i} className="break-words text-muted-foreground">
                {rule}
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
