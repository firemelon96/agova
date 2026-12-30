# ADR-0020: Transfers: one-way rides on scheduled trips

- Status: Accepted (owner, 2026-12-22: decisions 1–5 in planning, 6–10 as drawn on the canvas
  boards)
- Date: 2026-12-22
- Decision owner: Product owner

## Context

The pilot segment includes scheduled transfers (PD-001): vans and boats between towns, ports and
airports, such as Puerto Princesa to El Nido. ADR-0014 gave services a `kind`, `TOUR` only, and
left room for transfers; ADR-0015 made tours open every day they run and kept the departure
schedule form and API "for transfers".

A transfer sells what a tour already sells: seats on a departure shared with other guests
(joiners), or every seat of one departure to one group (private, with a price or rates by group
size, ADR-0014 decision 9). What differs is the route, how trips are scheduled, and that the
business needs to know where to pick each guest up.

The design comes first (wireframes canvas, page "Transfers (proposal)", 22 Dec 2026): the transfer's
page, Schedule trips, New service with a Tour or Transfer choice, a booking with its pick-up and
drop-off, and the guest's transfer page and booking form on phone and desktop.

## Decision drivers

- Reuse ADR-0004's allocation: PostgreSQL is the authority for seats; nothing is oversold.
- Keep tours exactly as they are.
- Smallest schema and fewest new rules that let a pilot transfer operator sell online.
- Pick-up places are guests' personal data: collect only what the business needs.

## Options considered

### A. A transfer is a service kind on the tour engine, one route each (selected)

Benefits: seats, private bookings, rates by group size, deposits, holds, requests and the public
booking flow already exist and are tested; a transfer adds a route and a pick-up place.
Trade-offs: a business with many routes makes one service per direction.

### B. One transfer service with many routes or stops

Benefits: one place to manage a network of routes.
Trade-offs: a new data model (routes, stops, per-route times and prices) and new booking rules;
more than a pilot needs.

### Scheduling: open by default (as tours) or staff schedule each trip (selected)

Open by default suits fixed daily timetables but would offer trips the business doesn't run.
Staff scheduling gives exact control and reuses the existing schedule form; a business with a
daily timetable schedules a month at a time.

### Return trips: one booking with two trips, or one way only (selected)

A round trip in one booking needs bookings with several items (the canvas's 18 Dec idea), a much
larger change. One way only keeps one booking, one trip.

## Decision

Owner decisions, 2026-12-22:

1. **A new service kind, `TRANSFER`, on the tour engine.** A transfer has one route: `from` and
   `to` (a town, port or airport; free text) and a travel time (the existing duration). It is
   never a package: no tour type choice, itinerary or "what's included".
2. **Shared seats or the whole vehicle.** Shared seats are priced per person (adult, child,
   infant), as joiners. The whole vehicle is a private booking: the private price or rates by
   group size (ADR-0014 decisions 4 and 9). A transfer offers shared, whole vehicle, or both.
   Deposits, unpaid holds, the online share, cooldowns and requests work as for tours (ADR-0004,
   ADR-0005).
3. **Staff schedule each trip.** A transfer is not open by default (ADR-0015 does not apply to
   it). Owners and admins (`services:manage`) schedule trips by dates, weekdays, times and seats
   in a dialog on the transfer's page (owner decision, 2026-12-24),
   with the existing schedule API, which now accepts transfers and still refuses tours. Guests and
   staff book only scheduled trips that have not started; there are no open starts, closed dates
   or operating weekdays for a transfer. A trip's seats change and a trip is cancelled as any
   departure (ADR-0004).
4. **The guest enters a pick-up place; drop-off is optional.** Stored on the booking, shown to
   staff on the booking, in the bookings list download and in each trip's guest list, and to the
   guest on "Your booking". Staff can edit both with the guest's details. *Amended 2026-12-22
   (owner decision):* emails never carry the places, since the guest typed them. Guest emails
   show the route and say the pick-up place is on "Your booking", keeping the rule of 2026-12-08
   that a guest email carries nothing the booker wrote. The business's email says to open the
   booking. A place that reads like a web address is hidden on "Your booking", as names are.
   *Amended 2026-12-22 (owner decision, after the security review):* text reads like a web
   address only with "://", "www.", an IP address, a known web ending ("name.com", "name.ph")
   or a path ("name.word/"), wide and ideographic dots counting as dots, so an address such as
   "St.Monica" is shown. The same check hides names in emails.
5. **One way only.** A return is a second transfer the other way, booked separately.

Confirmed by the owner as drawn on the boards, 2026-12-22:

6. **Pick-up is required** for every transfer booking, one line, up to 200 characters; drop-off
   up to 200 characters. A business with a fixed terminal names it in the description.
7. **A trip's time is when the vehicle leaves.** Kumpas does not schedule pick-up times: the
   business tells guests by message or in the description. The guest page shows an arrival time
   from the travel time ("arrives about 12:30").
8. **Seats:** the transfer's default seats are the vehicle's seats; each scheduled trip starts
   with them and can be changed in Departures, as today. The whole vehicle is offered only on a
   trip with no seats taken, as a private tour departure.
9. **The kind is chosen when the service is created** ("What are you selling?" in New service)
   and cannot change once the service has bookings. *Amended 2026-12-22 (owner decisions, after
   the security review):* nor while a transfer has upcoming scheduled trips, which would stay on
   a tour at times outside its periods; staff cancel or delete them first. A transfer's route
   cannot change while it has pending or confirmed bookings on trips not yet over, as a tour's
   type cannot.
10. **Where guests see transfers:** beside tours on the booking page, the website and the
    widget. Pick-up and drop-off are kept and removed with the booking's other guest details; the
    privacy page names them.
11. **A transfer's guest pages have their own design** (owner, 2026-12-30; canvas section "Guests
    booking a transfer"). The transfer's page leads with the route and asks everything but the
    pick-up at once: the group, the trip from a week's timetable, shared seats or the whole
    vehicle, then the price. Booking, price, deposit and seat rules are unchanged.
    - The public departures now carry a transfer's `capacity`, for the picture of its seats
      ("3 of 12 seats taken"). A tour's stays unsent, so its seats sold cannot be worked out.
    - The words are "vehicle" and "trip" where the boards say "van", since transfers include
      boats. Stops and bag limits come only from the business's own description.
    - Photos follow the tour rule: the Website plan, up to 10.
    - The swap button shows only when the business has a published transfer the other way, and not
      in the widget, which opens on one service.
    - After booking, the guest's page is a ticket. The guest's booking carries `travelMinutes`, the
      transfer's usual time, so the arrival on it is an estimate. "Book the way back" follows the
      swap button's rule and opens the other transfer with the same group: still its own booking.
    - The ages beside the counters (12 and over, 3 to 11, under 3) are the boards' words, the same
      for every business.

## Consequences

### Positive

- One allocation model for tours and transfers; private-vehicle bookings are as safe under
  concurrency as private tours.
- Tours are unchanged.
- Businesses get the pick-up list they now collect by chat.

### Negative / trade-offs

- One service per route and direction; a return is two bookings with two deposits.
- Businesses with a fixed daily timetable must schedule trips ahead, a month or so at a time.
- No pick-up times, stops, luggage limits or vehicle assignment in the product.

### Risks

- Code written for "every service is an open-by-default tour" (open dates, booking, late
  deposits, the public catalog, reports) must branch on kind; each path is tested for both kinds.
- Pick-up places are free text that guests type: validated and length-limited at the API, never
  shown to other guests, and kept out of logs.

## Follow-up actions

- [x] Owner confirms decisions 6–10 (2026-12-22)
- [x] Schema, migration and contract: `service_kind` `TRANSFER`, the route on the service, pick-up
      and drop-off on the booking, database checks; tests
- [x] API: services, scheduling for transfers, bookings (staff, public, late deposit), public
      catalog and emails; integration tests for both kinds and across tenants
- [ ] Dashboard: New service choice, the transfer's page, Schedule trips, bookings, downloads,
      guest list and New booking (built and tested, 2026-12-22; not yet looked at in a browser)
- [x] Public page and widget: the transfer page, booking form, confirmation and "Your booking";
      checked on phone and desktop (built and tested, 2026-12-22; looked at in a browser on both
      sizes and covered by browser tests, 2026-12-24)
- [x] "Whole vehicle", never "private trip", for a transfer everywhere people read it: the
      Departures list, the Overview and price lines, then (2026-12-24) email subjects, refusals,
      the seat check, the service form and its details. The CSV download keeps its one "Private"
      column for every type
- [x] SAD, privacy page and progress log; security review (2026-12-22: no Critical or High
      findings; the three Low ones fixed by the owner decisions in 4 and 9)

## References

- SAD §10 (domain and data), §11 (booking and availability), §14 (API routes)
- ADR-0004 (capacity-first booking), ADR-0005 (payments, holds), ADR-0014 (tour services; service
  kind; private rates), ADR-0015 (tours open by default; scheduling kept for transfers)
- PD-001 (pilot segment)
- Wireframes canvas, page "Transfers (proposal)"
