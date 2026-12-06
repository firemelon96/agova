import {
  BOOKING_AMOUNT_MAX_MINOR,
  type BookingPrice,
  type BookingPriceLine,
  type FeeCollection,
} from '@agova/validation';

// Booking prices (ADR-0004). Pure functions: the API's result is the one that counts, and the
// web's booking form shows the same numbers before saving.

export interface PricedService {
  name: string;
  adultPrice: number;
  /** Null: the service does not take children; likewise infants and the private option. */
  childPrice: number | null;
  infantPrice: number | null;
  privatePrice: number | null;
  /** Fees per adult and child, in the service's order. */
  fees: readonly { name: string; amount: number; collection: FeeCollection }[];
}

export interface Party {
  adults: number;
  children: number;
  infants: number;
  isPrivate: boolean;
}

export interface PriceOverride {
  amount: number;
  reason: string;
}

export type PriceRefusal = 'NO_CHILDREN' | 'NO_INFANTS' | 'NO_PRIVATE' | 'TOO_LARGE';

export type PriceResult =
  { ok: true; price: BookingPrice } | { ok: false; refusal: PriceRefusal; message: string };

const REFUSALS: Record<PriceRefusal, string> = {
  NO_CHILDREN: 'This service does not take children.',
  NO_INFANTS: 'This service does not take infants.',
  NO_PRIVATE: 'This service has no private option.',
  TOO_LARGE: 'This booking is too large to total. Split it into smaller bookings.',
};

function refuse(refusal: PriceRefusal): PriceResult {
  return { ok: false, refusal, message: REFUSALS[refusal] };
}

function line(
  kind: BookingPriceLine['kind'],
  label: string,
  quantity: number,
  unitAmount: number,
): BookingPriceLine {
  return { kind, label, quantity, unitAmount, amount: quantity * unitAmount };
}

/**
 * Prices a booking (ADR-0004 rules 1–3):
 * - shared seats are priced per adult, child and infant; a private booking takes the private
 *   price for the group;
 * - each fee is charged per adult and child, never per infant. A fee INCLUDED in the price is
 *   listed for information; a fee PAY_ON_DAY is added to the total;
 * - an override replaces the price, and fees paid on the day are still added on top.
 */
export function priceBooking(
  service: PricedService,
  party: Party,
  override?: PriceOverride,
): PriceResult {
  // A missing child or infant price means the service does not take them, private trips too.
  if (party.children > 0 && service.childPrice === null) return refuse('NO_CHILDREN');
  if (party.infants > 0 && service.infantPrice === null) return refuse('NO_INFANTS');
  const lines: BookingPriceLine[] = [];
  if (party.isPrivate) {
    if (service.privatePrice === null) return refuse('NO_PRIVATE');
    lines.push(line('PRIVATE', 'Private trip', 1, service.privatePrice));
  } else {
    lines.push(line('ADULT', 'Adult', party.adults, service.adultPrice));
    if (party.children > 0) {
      lines.push(line('CHILD', 'Child', party.children, service.childPrice ?? 0));
    }
    if (party.infants > 0) {
      lines.push(line('INFANT', 'Infant', party.infants, service.infantPrice ?? 0));
    }
  }
  const listPriceAmount = lines.reduce((sum, l) => sum + l.amount, 0);

  const payers = party.adults + party.children;
  let includedFeesAmount = 0;
  let payOnDayAmount = 0;
  for (const fee of service.fees) {
    const feeLine = { ...line('FEE', fee.name, payers, fee.amount), collection: fee.collection };
    lines.push(feeLine);
    if (fee.collection === 'INCLUDED') includedFeesAmount += feeLine.amount;
    else payOnDayAmount += feeLine.amount;
  }

  const priceAmount = override ? override.amount : listPriceAmount;
  const totalAmount = priceAmount + payOnDayAmount;
  if (
    [listPriceAmount, includedFeesAmount, payOnDayAmount, totalAmount].some(
      (amount) => amount > BOOKING_AMOUNT_MAX_MINOR,
    )
  ) {
    return refuse('TOO_LARGE');
  }
  return {
    ok: true,
    price: {
      serviceName: service.name,
      lines,
      listPriceAmount,
      priceAmount,
      includedFeesAmount,
      payOnDayAmount,
      totalAmount,
      overrideReason: override ? override.reason : null,
    },
  };
}
