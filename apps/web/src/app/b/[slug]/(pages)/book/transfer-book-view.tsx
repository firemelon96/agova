import { departureKey } from '@agova/validation';
import type { PublicCatalogResponse, PublicDeparture, PublicService } from '@agova/validation';
import { Notice } from '@/components/notice';
import { publicBase, type PublicChannel } from '@/lib/public-paths';
import { cannotTake, readTransferGroup, transferPickQuery } from '@/lib/public-transfer';
import { BackLink } from '../../back-link';
import { BeforeYouBook } from './before-you-book';
import { GuestTransferForm } from './guest-transfer-form';

/**
 * Where to pick the guest up, then the deposit (boards TransferBookWebsite and TransferBook), with
 * the trip, group and way chosen on the transfer's page. Whether they still fit is checked again
 * here, and by the API when the guest books.
 */
export function TransferBookView({
  slug,
  organization,
  service,
  departure,
  query,
  channel,
}: {
  slug: string;
  organization: PublicCatalogResponse['organization'];
  service: PublicService;
  departure: PublicDeparture;
  query: Record<string, string | string[] | undefined>;
  channel: PublicChannel;
}) {
  const group = readTransferGroup(query, service);
  const pick = { ...group, departure: departureKey(departure) };
  const fits = cannotTake(service, departure, group) === null;
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-5">
      <BackLink
        href={`${publicBase(slug, channel)}/services/${service.id}?${transferPickQuery(pick, departure)}#availability`}
      >
        Change the trip or seats
      </BackLink>
      {fits ? (
        <GuestTransferForm
          slug={slug}
          businessName={organization.name}
          currency={organization.currency}
          service={service}
          departure={departure}
          group={group}
          channel={channel}
          wide={channel === 'page'}
          after={<BeforeYouBook profile={organization.profile} />}
        />
      ) : (
        <Notice tone="info">
          {group.whole
            ? 'The whole vehicle cannot be booked online for your group on this trip. Choose another trip, or contact '
            : 'This trip has too few seats to book online for your group. Choose another trip, or contact '}
          {organization.name}.
        </Notice>
      )}
    </div>
  );
}
