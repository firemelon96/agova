# ADR-0015: Tours open for booking by default, with closed dates

- Status: Accepted
- Date: 2026-12-11
- Decision owner: Product owner
- Changes: ADR-0004 (staff schedule each departure before it is booked) and ADR-0014 decision 3
  (departures scheduled on dates for chosen periods), for tours. Both stay in force for the
  allocation rules and for transfers.

## Context

Under ADR-0004 a tour is bookable only on departures staff have scheduled. Operators of day and
package tours run every day unless the weather or the calendar says otherwise; scheduling each
date ahead is busywork, and a date not scheduled looks closed to guests. The owner wants tours open
by default, with the business closing what does not run.

Guests should pick a date from a row of date cards or a date picker, and for a package only the
start date, the end date following from its length.

Explicit departure scheduling remains the right model for transfers (fixed runs at set times), to
come later.

## Decision drivers

- Keep ADR-0004's allocation: PostgreSQL is the authority for seats, by one guarded update of a
  departure row, and nothing is oversold.
- Keep every rule built on departures (private trips, package windows, holds, requests, late
  deposits, the calendar) working unchanged.
- No busywork for the operator; closing is the exception.

## Considered options

1. **Departures created when first booked (selected).** A tour's open dates are worked out from
   its rules; the departure row for a date and start time is created by the first booking (or the
   first seat change) and then behaves as today.
2. **Pre-create departures for the whole booking window.** Simple reads, but thousands of empty
   rows per tour, regenerated whenever the rules change, and stale rows to clean up.
3. **A second, per-day capacity model for tours.** Duplicates the allocation, private and package
   rules for no gain.

## Decision

1. **Open by default.** A published tour with at least one start time (a departure period,
   ADR-0014) is open on every date from now until `SCHEDULE_AHEAD_MAX_DAYS` ahead, in the
   organization's timezone, except:
   - days of the week the tour does not operate (`operatingWeekdays`, all seven by default), and
   - dates the business closed for the tour (`service_closed_date`).

   Each open date offers one departure per start time, with the tour's default seats, until it
   starts (requests close 2 hours before, ADR-0004). A tour without a start time is not bookable.
2. **Closures are per tour** (owner decision, 2026-12-11), set by the owner or an admin
   (`services:manage`). Closed means closed for staff as well; reopening the date opens it again.
3. **A date with bookings cannot be closed** (owner decision, 2026-12-11): its bookings are
   cancelled first, as for cancelling a departure (ADR-0004). Making a weekday non-operating does
   not touch dates already booked; they stay as booked.
4. **Departures are created on first use.** Booking a date and start time creates its departure if
   there is none (the one-per-start unique index prevents two), then takes seats with ADR-0004's
   guarded update. The booking has already locked the tour's service row (shared, or exclusive for
   a private trip, ADR-0014), so creation cannot race a private package. Changing the seats of a
   date creates its departure with the new capacity. Existing departures keep their bookings.
5. **Packages: only the start date must be open** (owner decision, 2026-12-11). A running package
   continues through closed and non-operating days. Guests pick the start date; the end date is
   the start plus the package's days less one. ADR-0014 decision 5 (private packages close
   overlapping departures) is unchanged.
6. **Scheduling departures is for transfers.** The schedule form and API stay, unused for tours;
   the API refuses to schedule a tour's departures.
7. **Interface.** Guests choose a date from horizontal date cards with a date picker, then a start
   time. Dropdowns, date pickers and popovers use the shadcn components (`select`, `popover`,
   `calendar`); the calendar adds `react-day-picker` (MIT) as a dependency (owner approval,
   2026-12-11).
8. **A cancelled departure frees its start** (owner decision, 2026-12-12). The date and time are
   offered again; booking it creates a new departure with the tour's default seats beside the
   cancelled one, which keeps its cancelled bookings.
9. **A late deposit takes no seats on a date closed since its hold ended** (owner decision,
   2026-12-12): as for a departure that filled up, the booking stays expired and the payment
   shows as owed back ("Refund due"). The same applies to a weekday made non-operating.

## Consequences

### Positive

- A new tour is bookable as soon as it is published with a start time.
- One allocation model still covers every booking.

### Negative / trade-offs

- Availability is worked out per request from rules plus existing departures, not read from rows.
- A weekday turned off later leaves its already-booked dates running; staff see them listed.

### Risks

- Timezone edges: dates and starts are worked out in the organization's timezone, as departures
  are today.
- Every path that books by date must create the departure under the service lock; each is tested.

## Follow-up actions

- [x] shadcn `select`, `popover` and `calendar` (react-day-picker 9.14.0); native selects replaced
      (2026-12-11).
- [x] Schema and contract: operating weekdays, closed dates; owner/admin routes to close and reopen
  (`GET`, `PUT`, `DELETE .../services/:serviceId/closed-dates[/:date]`, 2026-12-11).
- [x] Open dates in the public and staff departure lists: open starts have `id` null; a cancelled
  departure frees its start, which is offered again (decision 8, 2026-12-12); staff departures carry `dateClosed`
  (2026-12-11). Booking screens list only created departures until booking by date.
- [x] Booking by date and start time, creating the departure; scheduling refused for tours: a
  booking names `departureId` or `start` (`serviceId`, `startsAt`); every booking checks the date
  is open; `PUT .../departures/by-start` sets a start's seats (2026-12-11).
- [x] Public flow: date cards, date picker, start times, package date range; the public catalog
  sends `operatingWeekdays` so the picker greys out days a tour does not run (2026-12-11).
- [x] Dashboard: operating days, closed-dates calendar, departures labels.
- [x] Decisions 8 and 9 (2026-12-12), and ADR-0014's tour type and days locked while booked.
