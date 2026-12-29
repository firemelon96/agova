import {
  hasPrivateOption,
  REQUEST_REPLY_HOURS,
  type PublicService,
  type ServiceKind,
} from '@agova/validation';
import { formatMoney, privateTierLabel } from '@/lib/services';

/** A service's prices and fees, as guests see them before booking (ADR-0004: the full cost). */
/**
 * Why guests cannot book this service on the page; the API decides `bookableOnline`. Only a
 * deposit the business cannot take online stops it: on-request services are requested online.
 */
export function notBookableMessage(service: { kind: ServiceKind }, businessName: string): string {
  const what = { TOUR: 'trip', TRANSFER: 'transfer', RENTAL: 'rental', ACCOMMODATION: 'stay' }[
    service.kind
  ];
  return `This ${what} needs a deposit paid online, which ${businessName} has not set up. Contact them to book it.`;
}

/** What a guest does to book: book at once, or send a request (ADR-0004 decision 3). */
export function bookVerb(service: Pick<PublicService, 'confirmationMode'>): string {
  return service.confirmationMode === 'ON_REQUEST' ? 'Request' : 'Book';
}

/**
 * Whether guests book this service's private trip on the page: booked instantly, with a deposit
 * paid online (ADR-0014 decision 6). The departures list says when a departure is still free.
 */
export function privateBookedOnline(
  service: Pick<
    PublicService,
    'privatePrice' | 'privateTiers' | 'confirmationMode' | 'depositPercent' | 'bookableOnline'
  >,
): boolean {
  return (
    hasPrivateOption(service) &&
    service.confirmationMode === 'INSTANT' &&
    service.depositPercent !== null &&
    service.bookableOnline
  );
}

export function PriceList({ service, currency }: { service: PublicService; currency: string }) {
  const money = (minor: number) => (minor === 0 ? 'Free' : formatMoney(minor, currency));
  // A transfer sells shared seats and the whole vehicle (ADR-0020).
  const transfer = service.kind === 'TRANSFER';
  const seat = transfer ? ' seat' : '';
  const groupWord = transfer ? 'Whole vehicle for your group' : 'Private trip for your group';
  const onlyWord = transfer
    ? 'Whole vehicle only, for your group'
    : 'Private trips only, for your group';
  return (
    <div className="grid gap-2 text-sm">
      <ul className="grid gap-1">
        {service.adultPrice !== null && (
          <li>
            <span className="font-semibold">{money(service.adultPrice)}</span> per adult{seat}
          </li>
        )}
        {service.childPrice !== null && (
          <li>
            <span className="font-semibold">{money(service.childPrice)}</span> per child{seat}
          </li>
        )}
        {service.infantPrice !== null && (
          <li>
            <span className="font-semibold">{money(service.infantPrice)}</span> per infant{seat}
          </li>
        )}
      </ul>
      {service.fees.length > 0 && (
        <ul className="grid gap-1 text-muted-foreground">
          {service.fees.map((fee, i) => (
            <li key={i}>
              {fee.name}: {formatMoney(fee.amount, currency)} per adult and child,{' '}
              {fee.collection === 'INCLUDED' ? 'included in the price' : 'paid on the day'}
            </li>
          ))}
        </ul>
      )}
      {service.confirmationMode === 'ON_REQUEST' && (
        <p data-testid="on-request">
          Booked on request: the business answers each request within {REQUEST_REPLY_HOURS} hours.
          You pay nothing until they approve.
        </p>
      )}
      {service.depositPercent !== null && (
        <p data-testid="deposit">
          Deposit: {service.depositPercent}% of the price, paid online{' '}
          {service.confirmationMode === 'ON_REQUEST'
            ? 'once your request is approved'
            : 'when you book'}
          .
        </p>
      )}
      {service.joinerEnabled && service.childPrice === null && (
        <p className="text-muted-foreground">
          This {transfer ? 'transfer' : 'trip'} does not take children.
        </p>
      )}
      {service.privateTiers.length > 0 && (
        <div
          data-testid="private-rates"
          className={service.joinerEnabled ? 'grid gap-1 text-muted-foreground' : 'grid gap-1'}
        >
          <p>
            {service.joinerEnabled ? groupWord : onlyWord}, priced by group size (adults and
            children; infants are not counted):
          </p>
          <ul className="grid gap-1">
            {service.privateTiers.map((tier) => (
              <li key={tier.upTo}>
                {privateTierLabel(tier.upTo)}:{' '}
                <span className="font-semibold">{formatMoney(tier.amount, currency)}</span> for the
                group
              </li>
            ))}
          </ul>
          <p>
            {privateBookedOnline(service)
              ? `Choose ${transfer ? 'the whole vehicle' : 'a private trip'} when you book. For a larger group, contact the business.`
              : 'Contact the business to book one.'}
          </p>
        </div>
      )}
      {service.privatePrice !== null && (
        <p className={service.joinerEnabled ? 'text-muted-foreground' : undefined}>
          {service.joinerEnabled ? groupWord : onlyWord}:{' '}
          <span className="font-semibold">{formatMoney(service.privatePrice, currency)}</span>
          {!service.joinerEnabled && ', guests of every age'}.{' '}
          {privateBookedOnline(service)
            ? 'Choose it when you book.'
            : 'Contact the business to book one.'}
        </p>
      )}
    </div>
  );
}
