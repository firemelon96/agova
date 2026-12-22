import {
  BOOKING_AMOUNT_MAX_MINOR,
  type BookingPrice,
  type BookingPriceLine,
  type FeeCollection,
  type PrivateTier,
  privateTierFor,
} from '@agova/validation';

// Booking prices (ADR-0004). Pure functions: the API's result is the one that counts, and the
// web's booking form shows the same numbers before saving.

export interface PricedService {
  name: string;
  /** A transfer's private booking is the whole vehicle, and its lines say so (ADR-0020). */
  kind: 'TOUR' | 'TRANSFER';
  /** False: a private-only tour, which has no per-person prices and takes every age (ADR-0014). */
  joinerEnabled: boolean;
  /** Null only on a private-only tour. */
  adultPrice: number | null;
  /**
   * Null: a tour with joiners does not take children; likewise infants. Null private price: no
   * private option.
   */
  childPrice: number | null;
  infantPrice: number | null;
  privatePrice: number | null;
  /**
   * Private rates by group size, in place of a single private price (ADR-0014, 2026-12-18):
   * the group's adults and children pay the first rate that fits; infants don't count.
   */
  privateTiers: readonly PrivateTier[];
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

export type PriceRefusal =
  | 'NO_CHILDREN'
  | 'NO_INFANTS'
  | 'NO_PRIVATE'
  | 'NO_SHARED'
  | 'PRIVATE_GROUP_TOO_LARGE'
  | 'TOO_LARGE';

export type PriceResult =
  { ok: true; price: BookingPrice } | { ok: false; refusal: PriceRefusal; message: string };

const REFUSALS: Record<PriceRefusal, string> = {
  NO_CHILDREN: 'This service does not take children.',
  NO_INFANTS: 'This service does not take infants.',
  NO_PRIVATE: 'This service has no private option.',
  NO_SHARED: 'This tour is private only. Book it as a private trip.',
  PRIVATE_GROUP_TOO_LARGE: 'This private trip has no rate for a group this large.',
  TOO_LARGE: 'This booking is too large to total. Split it into smaller bookings.',
};

/** The refusals worded for a vehicle (ADR-0020). */
const TRANSFER_REFUSALS: Partial<Record<PriceRefusal, string>> = {
  NO_PRIVATE: 'This transfer cannot be booked as the whole vehicle.',
  NO_SHARED: 'This transfer is whole vehicle only. Book the whole vehicle.',
  PRIVATE_GROUP_TOO_LARGE: 'This transfer has no whole-vehicle rate for a group this large.',
};

function refuseWith(refusal: PriceRefusal, message = REFUSALS[refusal]): PriceResult {
  return { ok: false, refusal, message };
}

function guestsWord(count: number): string {
  return count === 1 ? '1 guest' : `${count} guests`;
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
 *   price for the group, or the first rate by group size that fits its adults and children
 *   (ADR-0014, 2026-12-18). A group larger than the last rate is refused unless an override
 *   prices it;
 * - each fee is charged per adult and child, never per infant. A fee INCLUDED in the price is
 *   listed for information; a fee PAY_ON_DAY is added to the total;
 * - an override replaces the price, and fees paid on the day are still added on top.
 */
export function priceBooking(
  service: PricedService,
  party: Party,
  override?: PriceOverride,
): PriceResult {
  const transfer = service.kind === 'TRANSFER';
  const refuse = (refusal: PriceRefusal, message?: string): PriceResult =>
    refuseWith(refusal, message ?? (transfer ? TRANSFER_REFUSALS[refusal] : undefined));
  const whole = transfer ? 'Whole vehicle' : 'Private trip';
  if (!party.isPrivate && (!service.joinerEnabled || service.adultPrice === null)) {
    return refuse('NO_SHARED');
  }
  // On a tour with joiners, a missing child or infant price means it does not take them, private
  // trips too. A private-only tour takes every age (ADR-0014).
  if (service.joinerEnabled) {
    if (party.children > 0 && service.childPrice === null) return refuse('NO_CHILDREN');
    if (party.infants > 0 && service.infantPrice === null) return refuse('NO_INFANTS');
  }
  const lines: BookingPriceLine[] = [];
  if (party.isPrivate) {
    const guests = party.adults + party.children;
    const last = service.privateTiers.at(-1);
    if (service.privatePrice !== null) {
      lines.push(line('PRIVATE', whole, 1, service.privatePrice));
    } else if (last === undefined) {
      return refuse('NO_PRIVATE');
    } else {
      const tier = privateTierFor(service.privateTiers, guests);
      if (tier) {
        lines.push(line('PRIVATE', `${whole}, up to ${guestsWord(tier.upTo)}`, 1, tier.amount));
      } else if (override) {
        // No rate for this size: the override is the price, listed as the group's.
        lines.push(line('PRIVATE', `${whole}, ${guestsWord(guests)}`, 1, override.amount));
      } else {
        return refuse(
          'PRIVATE_GROUP_TOO_LARGE',
          `${transfer ? 'Whole-vehicle' : 'Private'} rates go up to ${guestsWord(last.upTo)}. For a larger group, contact the business.`,
        );
      }
    }
  } else if (service.adultPrice !== null) {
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
