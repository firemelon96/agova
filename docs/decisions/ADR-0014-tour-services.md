# ADR-0014: Tour services: day and package tours, joiner and private

- Status: Accepted; for tours, scheduling departures is replaced by ADR-0015 (open by default)
- Date: 2026-12-11
- Decision owner: Product owner

## Context

Operators sell two kinds of tour: a day tour (island hopping, a city tour, firefly watching) and
a package tour over several days (for example 3 days / 2 nights, with accommodation, transfers and
meals). Either can be sold to joiners, who share a departure's seats, to one private group, or both.
Later the product will offer transfers and appointments, which need time slots; tours do not.

ADR-0004 already models tours as capacity-based departures: each departure has its own seat count,
shared seats are taken with a guarded update, and a private booking takes every seat of one
departure for a price per group. This ADR extends that model; it does not replace it.

The brief also named "capacity modes, daily capacity and date overrides". None exist in the code:
capacity is per departure, and changing a departure's seats is the nearest thing to a date
override. This ADR keeps the departure model.

## Decision drivers

- Keep ADR-0004's allocation: PostgreSQL is the authority for seats, and nothing is oversold.
- Add the smallest schema that describes day and package tours.
- Leave room for transfers and appointments without building time slots now.

## Decision

1. **Service kind and tour type.** A service has a `kind`, `TOUR` for now; transfers and
   appointments are added as new kinds later. A tour is a `DAY` tour (a duration in minutes, as
   before) or a `PACKAGE` tour (a duration of 2–30 days with as many nights or one fewer). A
   package's minutes are its days × 24 hours, derived, so existing code that reads a duration
   keeps working.
2. **Booking modes.** A tour offers joiner booking, private booking, or both. Private is offered
   when the tour has a private price, as before; joiner booking can now be turned off. A
   private-only tour has no per-person prices and takes guests of every age (owner decision,
   2026-12-11); a tour with joiners keeps ADR-0004's rule that a missing child or infant price
   means it does not take them.
3. **Departure periods, not time slots.** A tour may list named departure periods, each with a
   start time in the organization's timezone (Morning 08:00, Afternoon 13:00, Night 18:30).
   Departures are scheduled on dates for chosen periods, and each keeps its period's name. Tours
   without periods are scheduled by start time, as before. There is no hourly slot inventory.
4. **Private exclusivity is per departure** (owner decision, 2026-12-11). A private booking takes
   every seat of its own departure and needs it empty, as in ADR-0004. Other periods of the same
   tour on the same date stay open to joiners and other private groups.
5. **Packages block overlapping departures** (owner decision, 2026-12-11). A private package
   booking also needs every other scheduled departure of the same tour whose days overlap its own
   to be empty, and closes them while it holds its seats. Its transaction locks the tour's service
   row exclusively (shared bookings and new departures of the tour wait), then those departures in
   id order. When the booking ends (cancelled, expired or declined), they reopen. A departure
   scheduled later inside a held package's days starts closed. "Closed" is worked out from the
   private departures of the tour, not stored: one stored "closed by" could not record a departure
   between two private packages (migration `20261211120000_departure_block_derived` drops the
   unused column). A shared booking on a package tour checks for an overlapping private departure
   after locking its own departure; a late deposit follows the same rules.
6. **Private booking online** (owner decision, 2026-12-11). Guests choose Shared or Private on the
   public page, among the modes the tour offers. Private online is offered only on tours that take
   a deposit, and the guest pays within the usual 15-minute hold. A private hold does not count
   toward the unpaid-hold share (ADR-0005), and the 1-hour cooldown for the same phone or email
   still applies. On on-request tours, private stays "contact the business".
7. **Package details are information.** A package has a day-by-day itinerary (title, description,
   activities, destinations) and a list of what is included (accommodation, transfers, meals,
   activities, other). They are shown to guests; there is no accommodation or transfer booking.
8. **Tour type and package days are locked while booked** (owner decision, 2026-12-12). They decide
   which dates a booking holds (decision 5), so they cannot change while the tour has pending or
   confirmed bookings on trips not yet over; other fields still change.
9. **Private rates by group size** (owner decision, 2026-12-18). Instead of one private price, a
   tour may list up to 10 rates, each "up to N guests: an amount for the whole group", N rising
   from one rate to the next. A tour has one private price or rates, never both (a database
   check). The group's adults and children count; infants don't, as with fees (ADR-0004). The
   group pays the first rate it fits, and its booking takes every seat as in decision 4. A group
   larger than the last rate cannot book online: guests are told to contact the business, and
   staff can book it only with a price override. Rates are stored as JSON on the service
   (`privateTiers`, migration `20261218150000_service_private_tiers`), checked by the API.

10. **Activity and key facts are information** (owner decision, 2026-12-31). Diving, trekking and
    the like stay tours: seats, prices and deposits work the same. A tour may name one activity
    from a fixed list and up to four short facts ("No licence needed"), on either plan. Guests see
    both on the trip's card and page, and can filter the trips once a business offers two or more
    activities. Kumpas does not check the facts when a guest books, and the widget does not show
    them.

## Consequences

### Positive

- Existing services become day tours with joiners on, unchanged.
- One allocation model for every tour; private packages are protected under concurrency.

### Negative / trade-offs

- A private package closes overlapping departures of its own tour only. Shared boats, vans and
  guides across tours remain ADR-0004's later "resources" slice.
- A package's duration in minutes is derived data, kept consistent by a database check.

### Risks

- Every path that gives seats back must also reopen blocked departures; each is tested.
- A private hold takes a whole departure for up to 15 minutes; the cooldown limits repeats.

## Follow-up actions

- [x] Schema, contract and service API: tour type, modes, duration, periods, itinerary, inclusions
      (2026-12-11; migration `20261211100000_tour_services`).
- [x] Scheduling departures by period (2026-12-11): staff schedule by period name or by time, never both; `departure.periodName` saved and returned to staff and guests.
- [x] Booking rules (2026-12-11): modes, private packages closing overlapping departures, private
      online with a deposit; public departures add `privateOnline` and show closed departures with
      no seats.
- [x] Public page (2026-12-11): type, duration in days and nights, itinerary, what is included,
      and a Shared or Private choice on the booking form among the ways the departure offers.
- [x] Dashboard forms and labels (2026-12-11): the service form takes the tour type, who can book,
      days and nights, departure periods, itinerary and inclusions; staff departures carry
      `closedByPackage`, and bookings their departure's `periodName`.
- [x] Private rates by group size (2026-12-18, decision 9): service API, pricing, public price
      list and booking form, staff New booking, and the service form's "By group size" rates.
