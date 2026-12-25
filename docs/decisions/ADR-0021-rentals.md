# ADR-0021: Rentals: numbered units held over a period

- Status: Accepted (owner, 2026-12-22: option A and decisions 1–3 in planning, 4–12 as written
  and drawn on the boards). Amended 2026-12-25: items out of use (decisions 13–19, by
  the owner, with the boards)
- Date: 2026-12-22
- Decision owner: Product owner

## Context

Palawan operators also rent things out: scooters, kayaks, snorkel sets, bikes. The SAD (§3.3)
lists inventory over a date range as "Design for later; requires overlap and inventory allocation
rules", and ADR-0004 says rentals "wait for a later model". Tours and transfers sell seats on a
departure (ADR-0004, ADR-0014, ADR-0020). A rental has no departure: a guest takes some of a
business's identical items at a time they choose and brings them back at a time they choose, so
two bookings conflict only when their periods overlap.

The design comes first (wireframes canvas, page "Services by type", 22 Dec 2026): the Rentals tab
and New rental drawer, the rental's own page, the staff New booking steps for a rental, a rental
booking, and rentals in the List and Week boards.

## Decision drivers

- PostgreSQL stays the authority: nothing is double-booked, even with two staff booking the last
  item at once (SAD §11.2: a read followed by an insert is unsafe).
- Tours and transfers keep working exactly as they do.
- The smallest model a pilot rental business can use; no per-item tracking in the product.
- Persisted instants in UTC; opening hours in the organization's timezone.

## Options considered

### A. Hidden numbered units, held over a period, guarded by an exclusion constraint (selected)

A rental with 6 scooters has 6 unit rows, numbered 1 to 6, that staff never see. A booking holds
specific units for a time range; a PostgreSQL exclusion constraint (`btree_gist`) refuses two holds
on one unit whose ranges overlap.

Benefits: the database itself makes double booking impossible, whatever the code does; "how many
are free from 09:00 to 13:00" is one query; ranges are half-open, so an item due back at 13:00 is
free at 13:00 (decision 3) with no special rule; units leave room for naming items later.
Trade-offs: an extension, a units table and a holds table; changing "how many you have" adds or
removes unit rows.

### B. Lock the rental and count overlapping bookings in code

Benefits: no extension, no units table.
Trade-offs: correctness rests on every write path taking the same lock; the database cannot check
it; counting the peak overlap within a period is harder than it looks.

### C. Fake hourly departures

Benefits: reuses seats on departures as they are.
Trade-offs: thousands of generated rows, a day rental becomes many seats on many departures, and
the guest-facing model is wrong. Rejected.

## Decision

Owner decisions, 2026-12-22:

1. **Option A.** A new service kind, `RENTAL`, with hidden numbered units; a booking holds
   specific units for its period; an exclusion constraint prevents overlaps.
2. **A security deposit or ID is said, not tracked.** A rental has an optional "Held at pick-up"
   line (such as "₱2,000 or an ID per scooter, returned when it comes back"), up to 200
   characters, shown to guests when they book and on the booking. Kumpas records no money and no
   ID for it; staff handle it at pick-up.
3. **Straight out again.** An item is free the moment it is due back: returned at 13:00, bookable
   from 13:00. No gap between rentals.

Confirmed by the owner as written and drawn on the boards, 2026-12-22:

4. **Staff first.** The first slice is staff booking a rental from New booking, and rentals in
   Bookings (Week, Month, day sheet, List). Guests booking online, with the deposit through
   PayMongo, is the next slice. Until then the public API and pages do not list rentals.
5. **The rental's settings.** Name, description, how many you have (1–200), each takes (guests
   per item, 1–20), rented by the hour, the day or both, the price per hour and per day, the
   shortest rental (hours or days), the deposit (%), where guests pick up and return, and opening
   and closing times. Closed dates as for tours (ADR-0015): no pick-ups on a closed date; rentals
   already booked across it stay booked.
6. **Periods.** Pick-ups start every 30 minutes while the rental is open. An hour rental is
   returned the same day, by closing time. A day rental runs one or more whole days and is
   returned at the pick-up time on its last day. Pick-up and return times are local to the
   organization's timezone; the period is stored as UTC instants.
7. **Price** is how many × hours × the hourly price, or how many × days × the daily price,
   computed in `packages/booking` and saved on the booking like a tour's. With "Both", the guest
   or staff choose hours or days.
8. **Party.** Guests are counted; the party can't exceed how many × each takes.
9. **Status as for tours.** Pending, confirmed, then completed, no-show or cancelled; there is no
   "out" or "returned" tracking. A cancelled or expired booking frees its units at once. Holds,
   deposits, requests and the online share work as for tours when guests can book (ADR-0004,
   ADR-0005).
10. **Changing "how many you have"** adds units, or removes the highest-numbered units that hold no
    upcoming booking; staff are told if it can't remove enough.
11. **Editing a rental booking** changes the guest and notes, as for a tour. Changing its period or
    how many is a later decision; until then staff cancel and book again.
12. **The kind is chosen at creation** and can't change once the service has bookings (ADR-0020
    decision 9).

Owner decisions, 2026-12-25, on items out of use (a flat tyre, a repair, a yearly service):

13. **Everyone on the team can take items out of use and put them back**, staff too (whoever has
    `bookings:manage`). Changing how many items the rental has stays with owners and admins
    (`services:manage`).
14. **Bookings in the way are never cancelled by Kumpas.** If too few items are free for the whole
    period, nothing changes, and staff see which bookings are in the way. They can cancel one,
    take out fewer, or end before the clash.
15. **"Until further notice" is allowed**: an item can be out with no end date.

Confirmed by the owner with the boards, 2026-12-25:

16. **Items are counted, not named**: "1 of 6 out of use", with an optional note of up to 200
    characters that only the team sees. Guests see only that fewer are free.
17. **Whole days, except now.** It starts now or at the start of a later day, and ends at the end
    of its last day, in the organization's timezone.
18. **"Back in use" works at once** and returns everything in that entry; items coming back on
    different days are entered separately. An entry isn't edited: to extend it, staff add another
    from the next day.
19. **Where it shows.** On the rental's page, above Details, and in Bookings Week, Month and the
    day sheet, as a count beside what is free.

### How it is built

- `service_kind` gains `RENTAL`; the rental's settings are columns on the service, null for other
  kinds, with check constraints.
- `rental_unit` (organization, service, number; unique per service).
- A booking has either a departure or a rental period, never both and never neither (a check
  constraint); `departureId` becomes optional. A rental booking stores its start, end, how many
  and hours-or-days.
- `rental_hold` (organization, booking, unit, `period tstzrange '[)'`) with
  `EXCLUDE USING gist (unit_id WITH =, period WITH &&)`. Holds are deleted, in the same
  transaction, when a booking is cancelled or expires.
- Allocation, in one transaction: lock the rental's service row, pick the lowest-numbered units
  with no overlapping hold, insert their holds, and fail with "taken" if fewer are free. The lock
  keeps two bookings from choosing the same units; the constraint is the backstop if any path
  forgets it. Every read and write is scoped by organization (ADR-0002).
- Items out of use (decisions 13–19; planned, not built): a `rental_outage` table (organization,
  service, count, start, optional end, note). A `rental_hold` belongs to either a booking or an
  outage, exactly one, so the same exclusion constraint covers both and every count of what is
  free includes them. Only an outage's hold may have no end. Taking items out locks the service
  row as a booking does. If enough items are free at every moment but no single unit is free for
  the whole period, holds that haven't started yet move between the hidden units.
- The booking contract gains a `rental` part (null for tours and transfers) and `departure`
  becomes nullable; every path that reads a booking's departure branches on kind and is tested for
  all three kinds.

## Consequences

### Positive

- Double booking is refused by the database, as seats are for departures.
- Tours and transfers keep their allocation; the shared booking lifecycle, guests, payments,
  notifications and reports carry over (SAD §11.1).
- Units leave room for naming items (a scooter's plate) later without a new model.

### Negative / trade-offs

- A second allocation path to keep correct and tested, and a booking without a departure, which
  much existing code assumes.
- No per-item check-out, damage or security-deposit records in the product.
- No changing a rental booking's period or count in the first slice.

### Risks

- Code that assumes every booking has a departure (staff and public bookings, late deposits,
  downloads, guest lists, the Overview, reports, emails, about 12 web files) must branch on kind;
  missing one fails at run time, so each path gets a test with a rental.
- Timezone: periods cross midnight and days; local-to-UTC conversion is done in one place and
  tested.
- The migration makes `booking.departure_id` nullable on a table with live data; reviewed by the
  database reviewer before it runs.

## Follow-up actions

- [x] Owner confirms decisions 4–12, and the ADR is accepted (2026-12-22)
- [x] SAD §3.3, §10.1 and §11.2 updated to the accepted decision (2026-12-22)
- [x] Schema and migration: `RENTAL`, rental settings, units, rental periods, holds, `btree_gist`,
      the exclusion and check constraints; database review (2026-12-22, `feat/rentals`; triggers
      also keep holds complete and periods fixed, see PROGRESS entry 82)
- [x] Price and limits in `packages/booking`, with tests (2026-12-22, `feat/rentals`)
- [x] Services API and dashboard: the Rentals tab, New rental drawer and the rental's page
      (2026-12-23, `feat/rentals`)
- [x] Allocation and the staff booking API, with concurrency tests on a real database and
      tenant-isolation tests: lock the rental's service row `FOR NO KEY UPDATE` on every path that
      writes holds or units, answer "taken" on SQLSTATE 23P01, and branch `settle.ts` and the hold
      sweep on rentals (database review, 2026-12-22). Done 2026-12-23 on `feat/rentals`; staff
      bookings are confirmed at once with no deposit, as for tours, and closed dates refuse
      pick-ups only (owner, 2026-12-23)
- [x] Staff New booking for a rental; rentals in Week, Month, the day sheet, the List, the
      booking's page and the Overview's recent bookings. Done 2026-12-23 on `feat/rentals`; a
      day's "free" is the rental's items less those out at its busiest moment
- [x] Emails and the booking page wording; progress log (2026-12-23)
- [x] Next slice, the public API: published rentals in the catalog, what is free for a period, a
      guest's booking with the deposit, and a deposit paid late (2026-12-23). A rental has no
      "confirm each booking" setting (decision 5), so guests' rental bookings are never requests
- [x] Next slice, the pages: the rental's public page and booking form, the booking page and
      website lists, and the widget (2026-12-23)
- [x] Limits on abuse of online booking (security review 2026-12-23; owner decisions 2026-12-24),
      for rentals only: without a deposit, one online booking takes at most half of a rental's
      items (rounded up); with one, a guest (phone number or inbox) has at most 2 unpaid rental
      bookings at a business at once, and an internet connection at most 5. The connection is kept
      in the API's memory only, never saved. A deposit paid late on a rental archived meanwhile is
      owed back
- [x] Edit booking on a rental's booking page: the guest and notes (decision 11; 2026-12-24)
- [x] Items out of use: owner confirms decisions 16–19 and the boards (2026-12-25)
- [x] Items out of use: migration, with database tests, rehearsed on a copy of the staging data and
      on a database with rental bookings (2026-12-25, `feat/rental-out-of-use`)
- [x] Items out of use: API, with concurrency and tenant-isolation tests (2026-12-25). What guests
      may take online is half of the items not out of use
- [x] Items out of use: the rental's page (2026-12-25)
- [x] Items out of use: Bookings Week, Month and the day sheet (2026-12-25)
- [ ] Items out of use: browser test, SAD and progress log

## References

- SAD §3.3 (booking models), §10 (domain and data), §11.1–11.2 (allocation, double booking)
- ADR-0002 (tenant scoping), ADR-0004 (capacity-first booking; rentals later), ADR-0005
  (payments, holds), ADR-0014 (service kind), ADR-0015 (closed dates), ADR-0020 (transfers; kind
  locked once booked)
- Wireframes canvas, page "Services by type": Rentals tab, New rental, and the "Rentals
  (proposal)" and "Rental items out of use (proposal)" rows
