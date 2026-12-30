import {
  REQUEST_REPLY_HOURS,
  SCHEDULE_AHEAD_MAX_DAYS,
  type PublicService,
} from '@agova/validation';
import { CalendarCheck, HandCoins, MapPin, Wallet } from 'lucide-react';
import { TourDetails } from '@/components/tour-details';
import { getServerEnv } from '@/env';
import { addDays, todayIn } from '@/lib/departures';
import { getPublicDepartures } from '@/lib/public';
import { publicBase, type PublicChannel } from '@/lib/public-paths';
import { askedDate, oppositeRoute, TRIPS_AHEAD } from '@/lib/public-transfer';
import { formatMoney } from '@/lib/services';
import { cn } from '@/lib/utils';
import { BackLink } from '../../../back-link';
import { publicContext } from '../../../data';
import { notBookableMessage } from '../../../price-list';
import { TransferPicker } from './transfer-picker';
import { TripPhotos } from './trip-photos';

interface TransferViewProps {
  slug: string;
  organization: { name: string; currency: string; timezone: string };
  service: PublicService;
  services: readonly PublicService[];
  query: Record<string, string | string[] | undefined>;
  channel: PublicChannel;
}

/**
 * A transfer's page, hosted or in the widget (ADR-0020; boards TransferGuest and
 * TransferGuestDesktop): it gets people from one place to another, so it leads with the route.
 */
export async function TransferView({
  slug,
  organization,
  service,
  services,
  query,
  channel,
}: TransferViewProps) {
  const today = todayIn(organization.timezone);
  const last = addDays(today, SCHEDULE_AHEAD_MAX_DAYS);
  const home = publicBase(slug, channel);
  // The widget opens on one service, over the business's own site: no way out to the others, and
  // no pictures or words beside the site's own (ADR-0006).
  const page = channel === 'page';
  const from = askedDate(query, today, last) ?? today;
  const end = addDays(from, TRIPS_AHEAD - 1);
  const range = { from, to: end < last ? end : last };
  const { apiBaseUrl, forwardedFor } = await publicContext();
  const result = await getPublicDepartures(apiBaseUrl, forwardedFor, slug, {
    ...range,
    serviceId: service.id,
  });

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-5">
      <div className="grid gap-3">
        {page && <BackLink href={`${home}#trips`}>All trips</BackLink>}
        <h2
          className={cn('text-xl font-semibold tracking-tight break-words', page && 'lg:text-2xl')}
        >
          {service.name}
        </h2>
      </div>
      <TransferPicker
        // Swapping the route opens another transfer: its page starts from its own trips.
        key={service.id}
        slug={slug}
        businessName={organization.name}
        currency={organization.currency}
        service={service}
        loaded={result.state === 'ok' ? { range, trips: result.departures } : null}
        today={today}
        last={last}
        home={home}
        opposite={
          page ? (oppositeRoute(services, service.routeFrom, service.routeTo)?.id ?? null) : null
        }
        wide={page}
        photos={
          page && service.photos.length > 0 ? (
            <section aria-labelledby="vehicle-heading" className="grid gap-4">
              <h3 id="vehicle-heading" className="text-2xl font-semibold tracking-tight">
                Your vehicle
              </h3>
              <TripPhotos
                name={service.name}
                photos={service.photos}
                mediaOrigin={getServerEnv().MEDIA_PUBLIC_URL}
                wide
              />
            </section>
          ) : null
        }
        about={<GoodToKnow service={service} currency={organization.currency} details={page} />}
        notBookable={
          service.bookableOnline ? null : (
            <p className="text-sm">{notBookableMessage(service, organization.name)}</p>
          )
        }
      />
    </div>
  );
}

/** What Kumpas knows about the ride, and what the business wrote; never made-up promises. */
function GoodToKnow({
  service,
  currency,
  details,
}: {
  service: PublicService;
  currency: string;
  details: boolean;
}) {
  const facts = [
    {
      icon: MapPin,
      title: 'Picked up at your door',
      text: `Your hotel or address in ${service.routeFrom ?? 'town'}. You enter it next.`,
    },
    ...(service.confirmationMode === 'ON_REQUEST'
      ? [
          {
            icon: CalendarCheck,
            title: 'Booked on request',
            text: `You get an answer within ${REQUEST_REPLY_HOURS} hours, and pay nothing until then.`,
          },
        ]
      : []),
    service.depositPercent === null
      ? { icon: Wallet, title: 'Pay on the day', text: 'Nothing to pay online.' }
      : {
          icon: Wallet,
          title: `${service.depositPercent}% ${service.confirmationMode === 'ON_REQUEST' ? 'once approved' : 'now'}, the rest on the day`,
          text: 'Paid on PayMongo’s secure page.',
        },
    ...service.fees.map((fee) => ({
      icon: HandCoins,
      title: `${fee.name}: ${formatMoney(fee.amount, currency)}`,
      text: `Per adult and child, ${fee.collection === 'INCLUDED' ? 'included in the price' : 'paid on the day'}.`,
    })),
  ];
  return (
    <section aria-label="Good to know" className="grid gap-6 border-t pt-8">
      {details && service.description && (
        <p className="break-words whitespace-pre-line">{service.description}</p>
      )}
      <ul className="grid gap-5 sm:grid-cols-2">
        {facts.map(({ icon: Icon, title, text }, i) => (
          <li key={i} className="flex gap-3">
            <Icon aria-hidden="true" className="mt-0.5 size-6 shrink-0 text-primary" />
            <span className="min-w-0">
              <span className="block font-semibold break-words">{title}</span>
              <span className="text-muted-foreground">{text}</span>
            </span>
          </li>
        ))}
      </ul>
      {details && <TourDetails service={service} />}
    </section>
  );
}
