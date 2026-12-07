import type { PublicService } from '@agova/validation';
import { formatMoney } from '@/lib/services';

/** A service's prices and fees, as guests see them before booking (ADR-0004: the full cost). */
/** Why guests cannot book this service on the page; the API decides `bookableOnline`. */
export function notBookableMessage(service: PublicService, businessName: string): string {
  return service.confirmationMode === 'ON_REQUEST'
    ? `This trip is booked on request. Contact ${businessName} to book it.`
    : `This trip needs a deposit paid online, which ${businessName} has not set up. Contact them to book it.`;
}

export function PriceList({ service, currency }: { service: PublicService; currency: string }) {
  const money = (minor: number) => (minor === 0 ? 'Free' : formatMoney(minor, currency));
  return (
    <div className="grid gap-2 text-sm">
      <ul className="grid gap-1">
        <li>
          <span className="font-semibold">{money(service.adultPrice)}</span> per adult
        </li>
        {service.childPrice !== null && (
          <li>
            <span className="font-semibold">{money(service.childPrice)}</span> per child
          </li>
        )}
        {service.infantPrice !== null && (
          <li>
            <span className="font-semibold">{money(service.infantPrice)}</span> per infant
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
      {service.depositPercent !== null && (
        <p data-testid="deposit">
          Deposit: {service.depositPercent}% of the price, paid online when you book.
        </p>
      )}
      {service.childPrice === null && (
        <p className="text-muted-foreground">This trip does not take children.</p>
      )}
      {service.privatePrice !== null && (
        <p className="text-muted-foreground">
          Private trip for your group: {formatMoney(service.privatePrice, currency)}. Contact the
          business to book one.
        </p>
      )}
    </div>
  );
}
