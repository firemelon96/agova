import type { PublicDeparture, PublicService } from '@agova/validation';

const seatCount = (n: number) => `${n} ${n === 1 ? 'seat' : 'seats'}`;

/**
 * What a departure says on the public page, and whether a guest can book it online. Fewer seats
 * can be booked online than are left when a deposit service's unpaid holds already take their
 * share (ADR-0005); the API decides `onlineSeatsLeft` with the rule that refuses a booking.
 */
export function departureAvailability(
  departure: Pick<PublicDeparture, 'seatsLeft' | 'onlineSeatsLeft'>,
): { label: string; bookable: boolean } {
  const { seatsLeft, onlineSeatsLeft } = departure;
  if (seatsLeft <= 0) return { label: 'Full', bookable: false };
  if (onlineSeatsLeft <= 0) {
    return {
      label: `${seatCount(seatsLeft)} left · Contact the business to book`,
      bookable: false,
    };
  }
  if (onlineSeatsLeft < seatsLeft) {
    return {
      label: `${seatCount(seatsLeft)} left · ${onlineSeatsLeft} can be booked online now`,
      bookable: true,
    };
  }
  return { label: `${seatCount(seatsLeft)} left`, bookable: true };
}

/** Why the party is too large to book online, or null. */
export function partyTooLarge(
  departure: Pick<PublicDeparture, 'seatsLeft' | 'onlineSeatsLeft'>,
  people: number,
): string | null {
  const online = Math.min(departure.onlineSeatsLeft, departure.seatsLeft);
  if (people <= online) return null;
  return online < departure.seatsLeft
    ? `Only ${seatCount(online)} can be booked online right now. Book fewer guests or contact the business.`
    : `Only ${online} ${online === 1 ? 'seat is' : 'seats are'} left.`;
}

export interface DepartureOffer {
  /** What the departure says on the public page. */
  label: string;
  /** Shared seats can be booked online. */
  shared: boolean;
  /** A private trip can be booked online (ADR-0014 decision 6). */
  private: boolean;
}

/**
 * How a guest can book a departure online: shared seats on a tour with joiners, a private trip
 * when the API says `privateOnline`. A private trip the business must book is mentioned only.
 */
export function departureOffer(
  service: Pick<PublicService, 'joinerEnabled'> & Partial<Pick<PublicService, 'kind'>>,
  departure: Pick<
    PublicDeparture,
    'seatsLeft' | 'onlineSeatsLeft' | 'privateAvailable' | 'privateOnline' | 'closed'
  >,
): DepartureOffer {
  // A private package of the same tour has these days (ADR-0014 decision 5): closed, not full.
  if (departure.closed) return { label: 'Closed', shared: false, private: false };
  // A transfer's private trip is the whole vehicle (ADR-0020).
  const whole = service.kind === 'TRANSFER' ? 'Whole vehicle' : 'Private trip';
  const privateNote = departure.privateOnline
    ? `${whole} available`
    : departure.privateAvailable
      ? `${whole}: contact the business`
      : null;
  if (!service.joinerEnabled) {
    return {
      label: privateNote ?? 'Not available',
      shared: false,
      private: departure.privateOnline,
    };
  }
  const shared = departureAvailability(departure);
  return {
    label:
      privateNote && departure.seatsLeft > 0 ? `${shared.label} · ${privateNote}` : shared.label,
    shared: shared.bookable,
    private: departure.privateOnline,
  };
}

/** Why a private group is too large for the departure, or null (it needs every seat free). */
export function groupTooLarge(
  departure: Pick<PublicDeparture, 'seatsLeft'>,
  people: number,
  transfer: boolean,
): string | null {
  return people <= departure.seatsLeft
    ? null
    : `${transfer ? 'The whole vehicle' : 'A private trip'} on this departure takes up to ${departure.seatsLeft} guests.`;
}
