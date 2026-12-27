# ADR-0022: Accommodation: rooms booked by the night

- Status: Option A accepted by the owner (2026-12-27), with prices by season and a fee for extra
  guests in the first version. Items marked "proposed" and the open questions are not decided
- Date: 2026-12-25
- Decision owner: Product owner

## Context

The pilot now includes one business that offers tours, transfers, rentals and accommodation
(PD-001, amended 2026-12-25). The first three have a model (ADR-0014, ADR-0020, ADR-0021).
Accommodation does not: the SAD (§3.3) says rooms and stays wait for their own decision.

A room is close to a rental: a business has a number of alike rooms, and two bookings conflict
only when their periods overlap. It differs in what guests expect. A stay is counted in nights, a
closed date means nobody sleeps there that night, and rooms are often sold on other sites too.

Accommodation inside a package tour stays information only (ADR-0014 decision 7). Dives,
expeditions and liveaboards are tours, by the day or as packages, not accommodation.

## Decision drivers

- PostgreSQL refuses a double booking, whatever the code does (SAD §11.2).
- Tours, transfers and rentals keep working exactly as they do.
- The pilot business's needs shape the first version, but only what other guesthouses would
  plausibly use is built.
- One allocation path for things held over a period, not two that can drift apart.

## Options considered

### A. A new kind that shares the rentals' units and holds (recommended)

A new service kind, `ACCOMMODATION`. Each room type is a service with numbered units, and a booking
holds units for its nights in the same tables, under the same exclusion constraint, as a rental.

Benefits: the no-overlap rule, the locking, items out of use and the release of holds are already
built and tested; one place to fix a fault.
Trade-offs: the `rental_*` tables and columns hold rooms as well, so their names say less than they
do; checks and triggers that name `RENTAL` must be widened, and rentals fully retested.

### B. A new kind with its own rooms and holds tables

Benefits: rentals are untouched; names are exact.
Trade-offs: a second copy of the constraint, triggers, allocation and out-of-use code, and a third
kind of booking for every query to read.

### C. A rental by the day, relabelled

Benefits: almost no work.
Trade-offs: the wrong rules: days instead of nights, opening hours and half-hour pick-ups, and
closed dates that stop only pick-ups. Not recommended.

## Decision

1. **Option A.** A room type is a service, such as "Fan room": how many there are and how many
   guests each sleeps. Dormitory beds are a room type whose units are beds for one guest.
2. **Rooms are counted, not named**, as rental items are. Staff choose the actual room on arrival.
3. **Settings.** Name, description, photos, how many rooms, guests included in the price, the most
   guests per room, the fee per extra guest, the normal price per night, season prices, the
   shortest stay in nights, check-in and check-out times, the deposit (%) and the address or place.
4. **Nights are what is held.** A stay holds its nights as whole local dates in the organization's
   timezone: from the arrival date up to, not including, the departure date. A room left in the
   morning can be taken again that afternoon. The check-in and check-out times are saved on the
   booking and shown to the guest, but do not decide what is free, so changing them later cannot
   make existing stays clash. Check-out is no later than check-in.
5. **One room for the whole stay.** A guest never changes room mid-stay. If enough rooms are free
   every night but no single one for the whole stay, holds of stays that have not started may move
   between the hidden units, as ADR-0021 does for items out of use.
6. **Price, by season** (owner, 2026-12-27). A room type has a normal nightly price and may have
   season prices: a name, a first and last night, and a nightly price, such as "Holy Week". Each
   night is charged at its own date's price, so a stay may cross into a season. Computed in
   `packages/booking`, and saved on the booking night by night, so later price changes never alter
   it. Proposed: a room type's seasons can't overlap (the database refuses it), and seasons are
   dates, not repeated each year. No weekend prices.
7. **Party and extra guests** (owner, 2026-12-27). Guests can't exceed rooms × the most guests per
   room. Guests above rooms × the guests included pay the extra guest fee, each, per night.
   Proposed: one fee for adults and children, the same in every season, and infants free and not
   counted.
8. **A closed date is a closed night**: no new stay may include it. Stays already booked across it
   stay booked. This differs from rentals, where only pick-ups are refused.
9. **Rooms out of use** work as ADR-0021 decisions 13–19. Staff can also use them to block rooms
   sold elsewhere, with a note only the team sees.
10. **Status, holds and deposits** as for tours and rentals (ADR-0004, ADR-0005). A cancelled or
    expired booking frees its rooms at once.
11. **Staff first, then guests online**, with limits on abuse of online booking at least as strict
    as those for rentals.
12. **Released last**, after transfers and rentals. It does not hold up the pilot.
13. **Listing details** (proposed, 2026-12-27). An accommodation also has a type of place (entire
    house, cottage or room), its bedrooms with the beds in each, how many bathrooms, an optional
    floor area, amenities and house rules (smoking, pets, parties, quiet hours and free text).
    Amenities are ticked from one fixed list kept in the code, plus free text, so every business
    uses the same words. These details are only shown: they never change the price, the most
    guests or what is free.
14. **An entire house** (proposed, 2026-12-27) is an accommodation with one unit. Nights, seasons,
    extra guests, the deposit and closed nights need no new rules. Selling the same house both
    whole and by the room does: each booking would have to close the other listing (question 10).

Not in the first version: guest reviews, a map, filtering by amenity, prices by weekday or length
of stay, housekeeping, meal plans, changing a booking's dates or rooms, choosing a particular room,
and one booking that combines a room with a tour, transfer or rental.

## Rooms also sold on other sites

The pilot business sells its rooms on Airbnb, Agoda or Booking.com too, so blocking them by hand
(decision 9) risks double bookings. What those sites offer, checked 2026-12-27:

| | Calendar links (iCal) | Channel manager |
|---|---|---|
| How | Each side reads the other's calendar of taken dates | A paid service passes rooms, prices and bookings both ways |
| Speed | Hours: [Airbnb](https://www.airbnb.com/help/article/99) reads every 3 hours | Close to immediate |
| Several rooms of one type | [Booking.com](https://partner.booking.com/en-gb/help/rates-availability/extranet-calendar/syncing-your-bookingcom-calendar-third-party-calendars) and [Agoda](https://partnerhub.agoda.com/how-do-i-connect-my-agoda-calendar-with-other-websites/) take calendars only for room types with one room (from search summaries; their pages could not be opened) | Yes |
| Cost | None | For example [Channex](https://channex.io/pricing): $130 a month, plus $7 per property |

Neither removes every double booking: with calendar links, two guests can book the same night
within the same few hours.

**Proposed:** build stays first, without sync, and decide on sync as a second step once question 4
is answered. Until then the business gives Kumpas its own rooms: some rooms are sold only through
Kumpas and the rest only on the other sites, so the two can never clash. If she already pays for a
channel manager, whether Kumpas can connect to it comes first.

## Open questions

For the pilot business. An answer may change the decision named.

| # | Question | Changes |
|---|---|---|
| 1 | Which room types, how many of each, and is a guest ever promised a particular room? | 1, 2 |
| 2 | Which seasons does she use, with what dates and prices? (Prices do change by season: decision 6) | 6 |
| 3 | How many guests does each room's price include, what is the fee, and do children or infants pay it? (There is a fee: decision 7) | 7 |
| 4 | Which sites sell her rooms, how many rooms of each type are listed on each, and does she already use a channel manager? | Sync |
| 5 | What deposit is taken, and what happens when a guest cancels? | 10 |
| 6 | When are check-in and check-out, and is there a shortest stay? | 3, 4 |
| 7 | How often does one guest book several things (room, van, tour), and do they pay once? If often, combined bookings need their own decision, across every kind | scope |
| 10 | Is a whole house also rented by the room? | 2, 14: linked listings need their own design |
| 11 | Is there a cleaning fee for each stay? | 6: one amount per booking, not per night |
| 12 | Is a refundable security deposit held at check-in? | 13: shown as a note, as for rentals; Kumpas records no money for it |

For the owner:

| # | Question | Recommendation |
|---|---|---|
| 8 | How late can a guest book online for tonight? | Until check-in time; staff at any time |
| 9 | What is the longest stay guests can book online? | 30 nights, as for rentals by the day |

## Consequences

### Positive

- The database refuses double-booked rooms from the first day.
- Guests, payments, emails, reports and the booking lifecycle carry over.

### Negative / trade-offs

- Tables named for rentals also hold rooms.
- Until sync is decided, rooms sold on other sites must be kept apart or blocked by hand.
- A guest who wants a room and a tour makes two bookings, each with its own deposit.

### Risks

- Code that treats every booking without a departure as a rental must branch on kind; each such
  path gets a test with a stay.
- Widening the rental checks and triggers touches tables with live data by then: back up first,
  database review before it runs, and the whole rentals suite again.
- One business is the only evidence for this model. Find a second before adding anything complex.

## Follow-up actions

- [ ] The pilot business's answers to questions 1–7; the owner's to 8 and 9
- [ ] Boards on the wireframes canvas, shown to the pilot business before any code
- [x] Owner accepts option A, season prices and the extra guest fee (2026-12-27)
- [ ] Owner confirms the proposed parts with the boards; SAD §3.3, §10.1 and §11.2 updated
- [ ] Migrations: the kind, its settings, and the rental checks and triggers widened, with database
      tests and a database review
- [ ] Decide on sync with other sites (question 4)
- [ ] Price and night rules in `packages/booking`; the contract in `packages/validation`
- [ ] Services API, the form and the service's page
- [ ] Staff booking, with concurrency and tenant-isolation tests
- [ ] Bookings Week, Month, day sheet and List, the Overview and emails
- [ ] Guests booking online: public API, pages, deposit and widget, with a security review and
      browser tests

## References

- PD-001 ([OPEN_DECISIONS.md](../architecture/OPEN_DECISIONS.md)); SAD §3.3, §11.1–11.2
- ADR-0002 (tenant scoping), ADR-0004 (bookings), ADR-0005 (payments, holds), ADR-0014 (package
  tours), ADR-0015 (closed dates), ADR-0021 (rentals, items out of use)
