# ADR-0022: Accommodation: rooms booked by the night

- Status: Option A accepted by the owner (2026-12-27), with prices by season and a fee for extra
  guests in the first version; the pilot business answered the main questions the same day,
  and the owner then approved every proposed part. The pilot business's remaining answers are assumed for now, not confirmed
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
   it. The business prices its peak season, holidays and Christmas, so seasons overlap: Holy Week
   falls inside the peak season. Where they do, the season with fewer nights sets the
   price, and two of equal length can't overlap. Seasons are dates, not repeated each year. No
   weekend prices.
7. **Party and extra guests** (owner, 2026-12-27). Guests can't exceed rooms × the most guests per
   room. Adults above rooms × the adults included pay the extra guest fee, each, per night.
   **Children never pay** (pilot business, 2026-12-27), so a booking saves adults and children
   apart. The fee is the same in every season; children count toward the most guests;
   infants are not counted.
8. **A closed date is a closed night**: no new stay may include it. Stays already booked across it
   stay booked. This differs from rentals, where only pick-ups are refused.
9. **Rooms out of use** work as ADR-0021 decisions 13–19. Staff can also use them to block rooms
   sold elsewhere, with a note only the team sees.
10. **Status, holds and deposits** as for tours and rentals (ADR-0004, ADR-0005). A cancelled or
    expired booking frees its rooms at once. Defaults (owner, 2026-12-27), which each business can change: a
    50% deposit with the rest at check-in, returned in full up to 14 days before check-in and kept
    after that. The terms are shown before the guest pays and saved on the booking. If the business
    cancels, the deposit is returned in full. Kumpas shows what is due back; staff send the refund.
11. **Staff first, then guests online**, with limits on abuse of online booking at least as strict
    as those for rentals. Guests can book tonight online until the check-in time; staff can book it
    at any time. A stay booked online is at most 30 nights, as for rentals by the day (owner,
    2026-12-27).
12. **Released last**, after transfers and rentals. It does not hold up the pilot.
13. **Listing details** (owner, 2026-12-27). An accommodation also has a type of place (entire
    house, cottage or room), its bedrooms with the beds in each, how many bathrooms, an optional
    floor area, amenities and house rules (smoking, pets, parties, quiet hours and free text).
    Amenities are ticked from one fixed list kept in the code, plus free text, so every business
    uses the same words. These details are only shown: they never change the price, the most
    guests or what is free.
14. **An entire house, whole and by the room** (pilot business, 2026-12-27: it is rented both
    ways). The house and each room type in it are separate accommodations, with their own prices.
    The house has no unit of its own. It lists the room types it is made of, and its
    booking holds every room in them for those nights. So:
    - booking the house closes its rooms, and booking one room closes the house but not the other
      rooms;
    - a room out of use closes the house for those nights;
    - a closed night closes only the listing it is set on, so staff can close the rooms over
      Christmas and still sell the whole house;
    - the existing database rule, one hold per unit at a time, refuses a double sale even when two
      guests book at the same moment;
    - every room of a listed type must be in the house, a room type belongs to one house at most,
      and a house can't be part of another.
    - which rooms the house has, and how many, does not change while it has a booking not yet over,
      because that booking holds the rooms it had (owner, 2026-12-29);
    - guests can book an entire house, or a listing made of rooms, online only with a deposit, since
      one booking closes all of it; without one it shows with the business's contact details, and
      staff can still book it (owner, 2026-12-30);
    - a guest whose unpaid hold ended waits an hour before holding the same listing, its house or its
      rooms again for overlapping nights. After a hold on one room, the house's other rooms stay
      open to them, so a real guest can switch rooms; that someone could go from room to room to
      keep the house closed is accepted (owner, 2026-12-30);
    - online, the house counts as one item, so one unpaid guest can hold it for 15 minutes; the
      usual limit, half of the units, would keep it from ever being booked online (owner,
      2026-12-29).

    A house rented only whole is an accommodation with one unit and needs none of this.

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

**Decided (owner, 2026-12-27):** no sync for now. Stays are built first and sync is a later
decision. Until then the business gives Kumpas its own rooms: some rooms are sold only through
Kumpas and the rest only on the other sites, so the two can never clash. If she already pays for a
channel manager, whether Kumpas can connect to it comes first.

## Assumed answers for the pilot

The owner chose (2026-12-27) to go ahead on assumed answers and correct them later. **None of these
is confirmed by the pilot business.** The rooms, dates and prices are the samples on the wireframes
canvas, to be replaced with the business's own.

| # | Question | Assumed | If it is wrong |
|---|---|---|---|
| 1 | Which room types, how many of each, and is a guest ever promised a particular room? | Garden room (2) and Beachfront cottage (1); no guest is promised a particular room. A room that must be promised is listed as its own type | Settings |
| 2 | What are the dates and prices of the peak season, the holidays and Christmas? | Christmas and New Year, nights of 20 Dec 2026 to 3 Jan 2027; peak season, 4 Jan to 31 May 2027; Holy Week, 21 to 28 Mar 2027. Garden room: ₱3,000 normally, then ₱4,500, ₱3,500 and ₱4,000 | Settings |
| 3 | How many adults does each room's price include, what is the fee for one more, and up to what age is a guest a child? | Garden room: 2 adults, at most 3 guests, ₱500 per extra adult per night. Children are 2 to 11, infants under 2; from 12 a guest counts as an adult | Settings; the ages are wording shown to guests |
| 5 | Do the default deposit and refund (50%, returned up to 14 days before) suit the business, at Christmas too? | Yes, the same all year | Settings; different terms by season would change decision 10 |
| 6 | When are check-in and check-out, and is there a shortest stay? | Check-in from 14:00, check-out by 11:00; 1 night for a room, 2 for the house | Settings; a longer shortest stay in some seasons would change decision 6 |
| 7 | How often does one guest book several things (room, van, tour), and do they pay once? | Rarely; each is its own booking with its own deposit | Combined bookings need their own decision, across every kind |
| 10 | Which rooms are in the house, and is any room type partly outside it? | Palm House has three bedrooms, each its own room type and all inside it. The Garden room and the cottage are not part of it | Settings; a type partly outside would change decision 14 |
| 11 | Is there a cleaning fee for each stay? | No, the price includes it | One amount per booking is added to decision 6 |
| 12 | Is a refundable security deposit held at check-in? | No. If there is one, the business says so in its house rules; Kumpas records no money for it | A line of its own, as for rentals |

Question 4 waits until sync is taken up: which sites sell the rooms, how many of each type on each,
and is a channel manager already in use? Questions 8 and 9, for the owner, are answered in
decision 11.

## Consequences

### Positive

- The database refuses double-booked rooms from the first day.
- Guests, payments, emails, reports and the booking lifecycle carry over.

### Negative / trade-offs

- Tables named for rentals also hold rooms.
- A house booking holds units of other listings. Today a hold, its booking and its unit must name
  the same service (foreign keys on `rental_hold`), so that rule is widened with care, and tested.
- One room booked early closes the whole house for those nights. Staff can close nights on the rooms
  to keep a busy week for whole-house groups (decision 14).
- Until sync is decided, rooms sold on other sites must be kept apart or blocked by hand.
- A guest who wants a room and a tour makes two bookings, each with its own deposit.

### Risks

- Code that treats every booking without a departure as a rental must branch on kind; each such
  path gets a test with a stay.
- Widening the rental checks and triggers touches tables with live data by then: back up first,
  database review before it runs, and the whole rentals suite again.
- Once any accommodation exists, an API from before this release cannot read it: do not roll back
  past it. If a migration stops on a lock timeout, mark it rolled back
  (`prisma migrate resolve --rolled-back <name>`) before running it again.
- Code locks the house before its rooms, rooms in order of id, and treats a deadlock as "taken".
- One business is the only evidence for this model. Find a second before adding anything complex.

## Follow-up actions

- [ ] The pilot business confirms or corrects the assumed answers, before its real rooms go live
- [ ] Boards on the wireframes canvas, shown to the pilot business before any code
- [x] Owner accepts option A, season prices and the extra guest fee (2026-12-27)
- [x] Owner approves the proposed parts, the check-in time limit and 30 nights (2026-12-27); SAD §3.3, §10.1 and §11.2 updated
- [x] Migrations: the kind, its settings, and the rental checks and triggers widened, with database
      tests and a database review (2026-12-29)
- [ ] Decide on sync with other sites (question 4)
- [x] Price and night rules in `packages/booking` (2026-12-29)
- [x] Services API, the form and the service's page, with season prices (2026-12-30); a house's
      rooms are linked later
- [x] Staff booking, closed nights and rooms out of use, with concurrency and tenant-isolation
      tests (2026-12-30)
- [x] Bookings Week, Month, day sheet and List, the Overview and emails (2026-12-30)
- [x] The entire house: its rooms linked on its page, booked whole or by the room, with tests of both
      booked at the same moment (2026-12-30)
- [x] Guests booking online: public API, pages, deposit and widget, with a security review and
      browser tests (2026-12-30)
- [x] Owner decides whether the wait after an unpaid hold covers all rooms of a house: no, kept as
      built (2026-12-30, decision 14)

## References

- PD-001 ([OPEN_DECISIONS.md](../architecture/OPEN_DECISIONS.md)); SAD §3.3, §11.1–11.2
- ADR-0002 (tenant scoping), ADR-0004 (bookings), ADR-0005 (payments, holds), ADR-0014 (package
  tours), ADR-0015 (closed dates), ADR-0021 (rentals, items out of use)
