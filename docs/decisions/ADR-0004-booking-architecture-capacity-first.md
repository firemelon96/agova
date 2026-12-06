# ADR-0004: Booking architecture and the first booking model (capacity-based departures)

- Status: Accepted
- Date: 2026-12-06
- Decision owner: Product owner (PD-002)

## Context

The SAD (§3.3) describes three booking models: capacity-based departures, inventory over date
ranges, and appointment slots. It says the MVP should implement and validate one model first,
and that the booking lifecycle should be shared while availability and allocation are specific
to each model (SAD §22, ADR-0004 topic).

PD-001 is decided: the pilot targets small and mid-sized Palawan tour and activity operators
(island hopping, dive trips, scheduled transfers). PD-002 had to be settled before the booking
schema.

## Decision drivers

- Fit the pilot segment's work: trips that leave at a set date and time with a limited number of
  seats.
- Never oversell (product principle). Allocation must be safe under concurrent bookings.
- Start narrow; add other models only from pilot evidence (SAD §18).

## Options considered

### Option A: Capacity-based departures (selected)

Benefits: matches tours, dive trips and scheduled transfers; one departure has one capacity, so
allocation is a single guarded update in PostgreSQL; the simplest of the three to prove safe.
Trade-offs: private charters (a whole boat for one group) and rentals do not fit directly.

### Option B: Inventory over date ranges

Benefits: fits rentals and charters sold as a unit.
Trade-offs: overlap and unit-assignment rules; not the main workflow of the chosen segment.

### Option C: Appointment slots

Benefits: year-round businesses.
Trade-offs: staff schedules and slot generation; a different segment from PD-001.

## Decision

The product owner chose Option A (2026-12-06). The first booking model is **capacity-based
departures**: a service has departures, each with a date, a start time in the organization's
IANA timezone (stored as a UTC instant), and a maximum number of participants. A booking takes a
number of seats from one departure, priced per person.

Architecture, from the approved SAD:

- Booking status, payment status and fulfillment are separate (SAD §5.1).
- The booking lifecycle is shared; availability and allocation sit behind a model-specific
  boundary, so a later model adds a strategy rather than a second booking system.
- PostgreSQL is the authority for capacity: seats are taken with a conditional update (or row
  lock) on the departure and the affected row count is checked; a concurrency test proves the
  last seat cannot be sold twice (SAD §11.2).

Not decided here, and to be settled by the pilot interviews
([pilot-interview-guide.md](../product/pilot-interview-guide.md)) before the booking schema is
designed:

1. Whether private charters are in the first release, and if so whether a charter takes the
   whole departure or is its own kind of booking.
2. Whether capacity belongs to the departure only or to a shared resource (a boat or van used by
   several tours).
3. Price structure: adult and child rates, and fees collected on top (environmental, permit,
   terminal).
4. How much of the booking volume staff enter by hand (walk-ins, agents, hotels) compared with
   guests on the public page.

Confirmation and payment rules stay with PD-003 to PD-005.

## Consequences

### Positive

- The booking schema can be designed once the interview answers are in.
- Allocation stays simple to reason about and to test.

### Negative / trade-offs

- Rentals, private charters sold as units, and appointment businesses wait for a later model.

### Risks

- If interviews show most revenue comes from private charters or agent sales, the scope of the
  first release changes. The open questions above exist to catch that before the schema.

## Follow-up actions

- [ ] Run 5–8 pilot interviews with the guide and record the answers to the four open questions.
- [ ] Decide PD-003 (confirmation) from the same interviews.
- [ ] Plan the booking schema and allocation slice.

## References

- SAD §3.3, §5.1, §11, §18, §22
- PRODUCT_BRIEF.md, OPEN_DECISIONS.md (PD-001, PD-002, PD-003)
- ADR-0001, ADR-0002
