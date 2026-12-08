import type { PublicDeparture } from '@agova/validation';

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
