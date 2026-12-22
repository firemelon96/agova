// Tours and transfers sell seats on departures; a rental never has a departure: its bookings
// hold units over a period (ADR-0021). departureKind and withDepartureKind (@agova/validation)
// narrow a service; onDeparture narrows a booking. Reaching a rental there is a bug, so they
// throw rather than guess.

/** A booking on a departure: tour and transfer code reads its departure. */
export function onDeparture<T extends { departure: unknown }>(
  booking: T,
): T & { departure: NonNullable<T['departure']> } & (T extends { departureId: unknown }
    ? { departureId: string }
    : unknown) {
  if (booking.departure === null || booking.departure === undefined) {
    throw new Error('A rental booking has no departure (ADR-0021).');
  }
  return booking as T & { departure: NonNullable<T['departure']> } & (T extends {
      departureId: unknown;
    }
      ? { departureId: string }
      : unknown);
}
