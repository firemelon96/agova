# ADR-0004: Booking architecture and the first booking model (capacity-based departures)

- Status: Accepted; for tours, scheduling departures is replaced by ADR-0015 (open by default)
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

### First-release scope: market defaults (owner decision, 2026-12-06)

Instead of waiting for the pilot interviews, the product owner chose to follow what established
tour booking platforms do (FareHarbor, Bókun, Checkfront, Rezdy) and to let the interviews
([pilot-interview-guide.md](../product/pilot-interview-guide.md)) revise these defaults:

1. **Private trips are in the first release.** A service can offer a private option that takes
   all of a departure's seats for a price per group; shared seats are priced per person (Bókun's
   "pricing category that fills every seat", Checkfront's one boat per booking).
2. **Shared boats and vans come after the gateway slice.** The first slice limits seats per
   departure. A later slice adds resources: a boat, van or guide used by several services, where a
   booking on one service reduces or closes the others at the same time (FareHarbor and
   Checkfront resources). The first schema must leave room for this without rework.
3. **Prices:** adult, child and infant prices per service. Fees per person (for example an
   environmental fee), each marked *included in the price* or *paid on the day*, so the guest
   sees the full cost before booking. Optional extras (lunch, gear) come later.
4. **Staff-entered bookings are in the first release**, with where each came from (walk-in,
   Messenger, phone, hotel or agent). Agent and reseller logins and commissions come later.

### Guest booking and online payment (owner decisions, 2026-12-06)

The goal: owners and admins publish services, guests book them on a public page and pay through
the payment gateway, and staff add bookings by hand when they do not come from the page.

1. **Online payment (PD-004):** each service sets a deposit percentage, 1–100 (100 is full
   payment). The balance is paid on the day and staff record it. Staff record offline payments
   (GCash, Maya, bank transfer, cash) from the first slice.
2. **Confirmation (PD-003):** a guest booking that needs payment is `PENDING` and holds its seats
   for 15 minutes. The gateway's verified notification confirms it; a browser redirect does not
   (SAD §12.4). An expired hold becomes `EXPIRED` and its seats return, released by a background
   process. Without online payment, a guest booking is confirmed at once.
3. **"On request" services:** the guest pays nothing when booking. The booking holds its seats as
   `PENDING`; the business approves or declines within 24 hours, otherwise it expires. After
   approval the guest gets a payment link.
   Implemented 2026-12-08 with these owner decisions: the reply time is 24 hours, never past the
   departure's start; requests close 2 hours before the departure; the guest's email is
   required; requests count toward the unpaid-hold share and the 1-hour cooldown (an
   unanswered expiry starts it, a decline does not); anyone with `bookings:manage` (owner,
   admin, staff) answers; after approval the guest has 24 hours, never past the start, to pay
   the deposit; a decline sends the guest a fixed message, and the note staff may add stays in
   the booking's history. Details in the follow-up below.
4. **Staff bookings** are `CONFIRMED` when saved; payment status comes from recorded payments.

Order of work:

1. **Slice 1:** catalog, departures, staff bookings, recorded payments.
2. **Slice 2:** the public booking page (organization slug, public catalog and seats left, guest
   booking without an account, a secure booking link, rate limits, idempotency keys). Guests pay
   on the day until slice 3.
3. **Slice 3:** the payment gateway on each business's own account (PD-005, PD-006 first),
   verified and idempotent notifications, holds and their expiry, confirmation emails (React
   Email).
4. **Then:** shared boats and vans, service images, reports.

### Slice 1 rules (owner decisions, 2026-12-06)

1. Staff may set a different total on a booking (for example an agent's net rate), with a
   required reason kept with the booking.
2. Everyone aboard takes a seat, infants included.
3. Fees apply to adults and children; infants pay none.
4. Staff can book a departure until it starts.
5. A departure with active bookings cannot be cancelled; its bookings are cancelled first.
   Moving a booking to another departure comes later.
6. One currency per organization, PHP by default, set by the operator (`org:create
   --currency`). Amounts are stored as whole minor units (centavos).
7. Payment records serve both recorded and gateway payments from the start (SAD §12.2
   statuses, provider and provider reference); a recorded payment is `SUCCEEDED` when saved.
   Bookings carry `PENDING` and `EXPIRED` and a hold expiry from the start, and pending
   bookings count against seats.

## Consequences

### Positive

- The booking schema can be designed now.
- Allocation stays simple to reason about and to test.

### Negative / trade-offs

- Rentals and appointment businesses wait for a later model.
- Until shared resources exist, an operator who uses one boat for several services must keep the
  departures from overlapping themselves.

### Risks

- The defaults come from platforms built mostly for other markets. If the Palawan interviews show
  a different practice (for example most sales through agents), the scope changes; the
  interviews should run before the pilot starts.

## Follow-up actions

- [x] Decide the first-release scope and PD-003/PD-004 (market defaults, 2026-12-06).
- [x] Plan and build the first booking slice: services, departures, prices and fees, private
      option, staff bookings, recorded payments, and allocation that cannot oversell
      (completed 2026-12-06).
  - [x] Part 1 (2026-12-06): catalog API. Organization currency (two-decimal ISO 4217 codes
        only, since amounts are hundredths), services with prices and fees, publish and archive,
        at most 200 services per organization.
  - [x] Part 2 (2026-12-06): catalog web pages at `/o/<id>/services`: list, create, edit,
        fees, publish and archive for owners and admins; a read-only view for staff. Amounts
        are typed in pesos and sent as centavos.
  - [x] Part 3 (2026-12-06): departures API. Single departures and schedules (weekdays and
        start times over up to 92 days, at most 500 per request) written in the organization's
        local time and stored in UTC; a time the clocks skip or repeat is refused. One
        scheduled departure per service and start; capacity changes, cancel (only with no
        seats taken) and delete (only upcoming ones; past departures stay as a record); the
        database keeps seats taken between 0 and the capacity. At most two years ahead.
  - [x] Part 4 (2026-12-06): departures web pages. A schedule form on the service page (dates,
        weekdays, start times, optional seats) and `/o/<id>/departures`, listed by local date
        with seats left and filters by date and service. Owners and admins change seats,
        cancel and delete upcoming departures; staff see the list only.
  - [x] Part 5 (2026-12-06): bookings API and `packages/booking` (price calculation). Staff
        bookings are `CONFIRMED` when saved and keep the price they were sold at; a booking's
        seats are taken by one guarded update of the departure (scheduled, not started, same
        organization, room for the party) in the same transaction, and given back the same way
        when it is cancelled. Pending, confirmed, completed and no-show bookings hold seats;
        cancelled and expired ones do not. Bookings reference their departure by
        `(departureId, organizationId)` with `ON DELETE RESTRICT`: a departure that ever had a
        booking, its service and its organization can no longer be deleted (cancel instead).
        Further owner decisions and defaults:
        - an override replaces the price; fees paid on the day are still added on top (owner
          decision, 2026-12-06);
        - pending or confirmed bookings can be cancelled at any time, with a reason;
        - once a departure starts, confirmed bookings can be marked completed or no-show, and
          one corrected to the other; they keep their seats;
        - staff can book draft services; archived services take no new bookings;
        - a service without a child or infant price takes no children or infants, private trips
          included;
        - every new booking carries an idempotency key, so a retried request returns the
          booking it already made instead of taking the seats twice;
        - error logs keep only the kind, code and constraint of database errors, never their
          message, which can quote guests' details.
  - [x] Part 6 (2026-12-06): recorded payments API. Staff record payments (cash, GCash,
        Maya, bank transfer, other) with a received time up to a year back; owners and admins
        record refunds and void mistakes, with a reason (owner decision, 2026-12-06: whoever
        takes the money cannot also erase it; `payments:adjust`, ADR-0012). Payments are their
        own records, `SUCCEEDED` when saved, never deleted, and a booking's payment status is
        calculated from them: what it is charged (its total, nothing once cancelled or
        expired) less what was paid net of refunds, as `UNPAID`, `PARTIAL`, `PAID` or
        `OVERPAID`. Refunds never exceed what was paid, under concurrency too; every new
        payment carries an idempotency key, and reusing one for a different payment is
        refused. At most 50 payments and refunds per booking; counted payments never total
        more than one booking's maximum.
  - [x] Part 7 (2026-12-06): bookings and payments web pages. A Bookings tab with the day's
        manifest at `/o/<id>/bookings`, grouped by departure; a new-booking form whose total is
        worked out as staff type with the API's own rules (`packages/booking`), including the
        private option and a price override with a reason; and a booking page with payments,
        refunds and voids (refunds and voids for owners and admins only), cancelling with a
        reason, completed and no-show once the departure starts, and the booking's history. A
        cancelled booking shows "Nothing owed" when nothing was paid and "Refunded" once its
        money went back. Reusing an idempotency key with a different booking, or with a
        payment whose reference, note or received time differs, is now refused (409) instead
        of returning the first one. Known gap: the received time of a payment is not editable
        in the web form yet (it is the time of saving; the API accepts one up to a year back).
  - [x] Slice 3 (gateway) must: let `receivedAt` and `method` be empty, or add methods, for
        gateway attempts not yet paid; count pending refunds against what was paid and tie a
        gateway refund to its charge; add a unique `(provider, providerReference)` for
        webhook idempotency, with server-made idempotency keys for webhook-created rows; add
        the provider to `payment_provider`. Done in ADR-0005 part 1 (2026-12-07): `PAYMONGO`
        and `CARD` added, `method` and `receivedAt` empty only until paid (database checks),
        unique `(provider, providerReference)`; webhook events are stored once per organization
        in `webhook_event` (part 5). Moved to a later plan: gateway refunds are made in
        PayMongo's dashboard and recorded as manual refunds, so no refund is tied to its charge
        and no pending refunds exist to count.
  - [ ] Before any user account can be deleted: keep who recorded, voided or created money and
        booking records (today `SET NULL`; no path deletes a user yet).
- [x] Plan and build slice 2, the public booking page (planned and completed 2026-12-07). It must refuse draft
      services on the public path, and look a booking up by its reference only together with the
      guest's phone or email, rate-limited, with the same answer for an unknown reference and a
      wrong contact. Owner decisions (2026-12-07):
      - "On request" services are listed but not bookable online until slice 3 (holds and
        expiry); online bookings are for instant services, `CONFIRMED` at once, paid on the day;
      - the operator gives each organization its public address (slug); without one there is no
        public page. Changed later the same day (owner decision, 2026-12-07): the address is made
        from the organization's name, and only the operator changes it (owners do not);
      - the guest's booking link is view only: guests ask the business to cancel;
      - online booking closes when the departure starts, as for staff.
      - private trips are not bookable online until slice 3: one unpaid request would take every
        seat of a departure; the page shows the private price and asks guests to contact the
        business, and staff book private trips as before.
  - [x] Part 1 (2026-12-07): `organization.slug` (3–40 lowercase letters, digits and single
        hyphens, unique, checked by the database; reserved words such as `admin` and `sign-in`
        refused by the shared schema), set by `org:create --slug` and `org:set-slug` (`--clear`
        removes the page). A taken address is refused before anyone is invited. A new booking
        source, `ONLINE`, which staff cannot choose.
  - [x] Part 2 (2026-12-07): public read API at `/api/v1/public/organizations/:slug`, without a
        session: the business (name, timezone, currency) and its published services with prices
        and fees, "on request" ones marked; and `/departures` by local date (at most 31 days):
        scheduled, not started, not held by a private group, of published services, with seats
        left (full ones listed) and whether a private trip is still possible. The capacity is not
        sent, so seats sold cannot be worked out. Drafts, archived services and other
        organizations never show; an unknown or removed address is 404. Answers are `no-store`.
        120 reads a minute per client (in-memory, single instance): an IPv4 address or an IPv6
        /64; requests without a usable `X-Forwarded-For` share one bucket, and the key table drops
        its oldest entry when full. Part 4 must forward the guest's `X-Forwarded-For` from the
        web app's server-side reads, or they share that bucket.
  - [x] Part 3 (2026-12-07): guest booking API at `/api/v1/public/organizations/:slug/bookings`,
        through the same transaction and guarded seat update as staff bookings. Guest bookings
        are `CONFIRMED`, source `ONLINE`, with no creator, at the listed price; the request is
        strict (no source, price or override), and private trips are refused. Draft and archived services are refused as
        unknown departures and "on request" services with a message to contact the business,
        checked under the service's share lock. Same idempotency rules as staff bookings. The
        booking link is `/b/<slug>/bookings/<reference>?t=<token>`: an HMAC of the organization
        and booking ids under a key derived from `BETTER_AUTH_SECRET` (no new setting; rotating
        that secret ends all links), so a retried booking gets the same link. The link shows the
        guest's view only: masked phone and email, no notes, source, payments, history or staff,
        and no price lines or reason when staff overrode the price; plus what is left to pay. A
        wrong or missing token is the same 404 as an unknown reference. Lookup by reference and
        phone (any formatting; last 10 digits) or email (any case) returns the link, with one
        answer for every miss. Limits: 10 booking attempts per client per 10 minutes; 10 lookups
        per client, and 5 misses per reference, per 15 minutes (only misses count per reference,
        so a stranger cannot lock the guest out). Known gaps: a leaked link cannot be revoked
        alone (only by rotating the secret; a per-booking token version would fix it); the API
        refuses cross-site writes, so a future embedded widget needs its own design.
  - [x] Part 4 (2026-12-07): public web pages at `/b/<slug>`: the business's trips with prices,
        fees (included or paid on the day) and the private price ("contact the business");
        "on request" trips marked, without a booking button; a trip's departures a week at a
        time with seats left (full ones marked); the guest form with the live total from
        `packages/booking` and "nothing to pay now"; the booking link page (reference, status,
        trip, party, masked contact, price, what to pay on the day, how to find it again and to
        contact the business to change or cancel); and "Find my booking". The link page sends
        `Referrer-Policy: no-referrer` and is not indexed; `next dev` does not print link URLs.
        The web server forwards the guest's `X-Forwarded-For` on its reads, so the API's limits
        count guests. Guests see no AGOVA account link. Staff see the public address on the
        organization overview and online bookings as "Online"; the staff form does not offer
        it. Checked in headless Chrome, desktop and mobile, with no CSP violations.
  - [x] Part 5 (2026-12-07): slice closed. Known gaps, accepted for the pilot:
        - seat hoarding: an online booking costs nothing, so someone can book seats they never
          use; rate limits slow it and staff cancel by hand. Slice 3 holds and deposits fix it
          for services with a deposit (an unpaid hold ends after 15 minutes); services without
          one can still be booked for free; unpaid holds together take at most half of a
          departure's seats (owner decision 2026-12-07, done 2026-12-08, ADR-0005);
        - no emails: the business is not told of a new online booking (staff see it in the
          manifest as "Online") and the guest gets no confirmation, only the link page and
          "Find my booking". Confirmation emails come with slice 3 (React Email). The business
          notice was added the same day (below);
        - the rate limits live in the API's memory: one instance only, reset on restart
          (ADR-0009 checklist);
        - a leaked booking link cannot be revoked alone (see part 3); it is view only;
        - "on request" services and private trips are not bookable online until slice 3;
        - no embedded widget: the API refuses cross-site writes, so a widget needs its own
          design.
  - [x] Address from the name (2026-12-07, owner decision): `org:create` without `--slug` makes
        the address from the name (`slugFromName`: accents removed, lowercase, hyphens, at most 40
        characters; "-business" added to a short or reserved one) and takes the first free one of
        it, `-2`, `-3` and so on, trying again if another organization takes it at the same
        moment. A migration gave every existing organization without one its address the same
        way. Only the operator changes it (`org:set-slug`, `--clear` takes the page down). Every
        member sees the full address on the overview, with Open, Copy link and Share (where the
        browser can share). Known gap: a changed address breaks links already shared, booking
        links included; there are no redirects from old addresses.
  - [x] New online booking email (2026-12-07, owner decisions): each new online booking emails
        the organization's owner and admins with a verified address (staff and invitees who
        have not accepted get nothing), with a plain-text part and, since 2026-12-08, an HTML part in the shared layout (ADR-0010): trip, local date and time, party, the
        guest's name and phone (and email if given), what is left to pay on the day, and a link
        to the booking. Guest notes are only flagged, never quoted; guest-written values are
        put on one line and shortened, and a name that looks like a web address is replaced by
        "open the booking to see the name"; the booking-link token is never in it. At most 30
        such emails per organization per hour (in memory); past that they are skipped and
        logged, so bookings from many addresses cannot flood inboxes or use up the email quota
        that sign-in emails share. Staff bookings
        and replays send nothing. Sent after the guest's answer, best effort: a failure is
        logged with ids and the error kind only and never undoes the booking. Known gaps: not
        a durable queue (SAD FR-NOT-01 asks for queued delivery), so an email is lost if the
        API stops between saving and sending; move it into a background job when slice 3 adds
        one. No opt-out until there are notification settings.
- [x] Plan and build slice 3, payments and holds (planned and completed 2026-12-07): PayMongo on
      each business's own account (PD-005, PD-006 decided 2026-12-07; [ADR-0005](ADR-0005-payments-paymongo-business-accounts.md)),
      deposits per service, 15-minute holds released inside the API, verified webhooks. On-request
      approvals, private trips online, guest confirmation emails and gateway refunds come in later
      plans. The eight parts, their reviews and known gaps are in ADR-0005; setup in
      [paymongo.md](../paymongo.md). Before real money: verify against PayMongo with test keys,
      confirm PayMongo's platform terms, decide on repeated holds, and choose hosting (PD-007).
- [x] Guest confirmation email (2026-12-08, owner decisions): when an online booking is confirmed
      (at once for an instant booking; when its deposit is paid, by webhook or by the hold sweep),
      a guest who gave an email address gets the trip, local time with the timezone, party, what
      was paid and what is left to pay on the day, their own view-only booking link (kept
      private, the email says so) and "to change or cancel, contact <business>", with the
      business's contact phone and email when its public page settings have them (ADR-0012,
      2026-12-08; never its website or other links). Staff bookings send nothing; nor does an organization without
      a public page (the link lives there). Anyone can type any address, so the email may reach a
      stranger: it carries nothing the booker wrote (no name, phone or notes) and says to ignore
      it if you did not book. At most 30 per organization and 3 per inbox an hour (case, `+tags`
      and Gmail dots count as one inbox; a refusal for one inbox does not use the
      organization's allowance; in memory, reset on restart, like the other limits); past that
      it is skipped and logged. At most 50 a day across all organizations (owner decision,
      2026-12-08), well below the email provider's daily quota that sign-in and reset emails
      share; reaching it is logged as an error. Security review (2026-12-08), accepted for the
      pilot: within that cap, one address can get 3 an hour from each business, each needing a
      real confirmed booking; organization and service
      names are not checked for links (only the operator creates organizations; owners may
      rename, and names that look like AGOVA are refused, ADR-0012); the link
      cannot be revoked for one booking and does not expire. Best effort after the confirmation, like the business's email: never undoes it,
      logged without the address. Same layout as every email (ADR-0010).
- [x] On-request bookings (decision 3; planned and completed 2026-12-08, owner decisions above):
      - A guest's booking of an on-request service is a request: `PENDING`, `isRequest`, unpaid,
        holding its seats until the reply time ends (`holdExpiresAt`). Database checks: only a
        request is approved, only an approved one names its approver, and a request always has
        an email. Staff bookings of the same service are confirmed at once, as before.
      - Staff answer it from the booking page (`POST .../bookings/:id/approve` and `/decline`,
        strict empty or `{note}` bodies) or find it in the list above the bookings
        (`GET .../bookings/requests`). Approving without a deposit confirms it. With a deposit,
        the PayMongo checkout opens first, outside the transaction, so nothing changes while
        PayMongo is down (503, try again); the approval and its payment attempt are then saved
        together, an unused checkout is closed again, and only the verified payment confirms
        the booking (ADR-0005). Declining cancels it and releases the seats. Approving and
        declining again change nothing; approve, decline and the hold sweep lock the booking row,
        so exactly one wins. A waiting request is declined, not cancelled; once approved, it is
        cancelled like any booking.
      - The hold sweep expires an unanswered request with its own reason ("The business did not
        reply to the request in time."); an approved one left unpaid expires like any unpaid
        hold. A departure with a waiting request cannot be cancelled until it is answered
        (departures cancel only with no seats taken).
      - Emails: the owner and admins get "New booking request" with the local reply-by time;
        the guest gets "request sent", then "Booking confirmed", "Request approved, pay the
        deposit" (linking to their booking page, never to PayMongo directly), "declined" or
        "expired". Guest emails carry nothing the booker wrote. The guest's own emails ("request
        sent", "expired") share the confirmation limits (3 per inbox an hour, 30 per business an
        hour, 50 a day); the answers staff send (approved, declined, then confirmed) do not
        count toward or wait for them (owner decision below). No email when an approved request
        expires unpaid, as for instant deposits.
      - The public page offers "Request" instead of "Book", counts requests toward the seats
        guests can take online, and shows none within the 2-hour cutoff; the booking page shows
        the request waiting, approved, declined or expired.
      - Security review (2026-12-08): no high findings. Fixed: the cooldown now matches an email
        by inbox (case, dots and `+tags` in Gmail ignored), as the email limits do; approving
        opens the PayMongo key and checkout only when the request has a deposit. Owner decisions
        on its findings:
        - At most one waiting request per phone or inbox on a departure (409 "You already have
          a booking request waiting…"); a decline frees it, and another departure is another
          request.
        - A request with a deposit cannot be approved less than 60 minutes before the departure
          (`REQUEST_PAY_MIN_MINUTES`; 409, and no checkout opened): too little time to pay.
          The booking page then offers only Decline. Without a deposit it can still be approved.
        - The answers staff send are exempt from the guest email limits (above), so strangers
          filling the limits cannot keep a guest from hearing the answer.
        - The guest's booking page shows "(name hidden)" for a name that reads like a web
          address, as the emails already leave such names out.
        Accepted, for later: a checkout PayMongo opened but the approval failed to save is only
        logged (a reconciliation job later); expiry times use the API's clock and the database's
        `now()` in places, so they must stay in sync; the rate and email limits rely on the edge
        overwriting `X-Forwarded-For` and on a single API instance (memory, ADR-0009).
      - Not done: no request count in the sidebar (the list is on the Bookings page); staff can
        still record a payment on a waiting request.
  - [ ] When a settings endpoint can change the currency: refuse it once services or bookings
        exist.
- [x] Editing a booking and the calendar (2026-12-09, owner decisions): staff edit only the
      guest's name, phone and email, the source note and the notes, of staff and online bookings
      alike (`PATCH .../bookings/:bookingId`, the whole set each time, unknown fields refused).
      Party, departure, price, source, payments and status do not change there, since they move
      seats or money; changing the party or moving to another departure needs its own decision
      (repricing, a paid deposit, an open hold). Cancelled and expired bookings are not edited;
      completed and no-show ones are. No history row is written for an edit (`updatedAt` only).
      The Bookings page has Day | Week | Month: Week and Month are FullCalendar (read-only, no
      dragging, since a booking's time is its departure's), each booking at its departure's local
      time; clicking a booking opens a summary with Edit and Open booking, clicking a day opens
      "New booking" in a dialog. Note: changing an online booking's phone or email changes what
      "Find my booking" and later guest emails use.
- [x] Calendar refinements and New booking in steps (2026-12-12, owner decisions, from the
      wireframes canvas): Week and Month filter by service and status (`?service=`, `?status=`,
      pending and confirmed by default); weeks start on Sunday; a closed date shows as
      "Closed: Tour A" on the day, and the day is shaded only when one service is shown;
      package bookings show as one bar from their first to their last day, apart from the day
      tours' timed chips, and their details give the start and end dates. New booking is one set of steps wherever
      it starts (the calendar, the day view, `/bookings/new`): trip, date and departure,
      guests, seats and price (the departure read again; "Price charged instead" needs a
      reason), review, then done. Seats are held only when staff confirm, and the API checks
      everything again.
- [x] Bookings views (2026-12-12, owner request): Month | Week | List, Month the default. The
      day view is gone, since the pilot's tours are not booked by time slot; an older `?date=`
      link opens that date's month. The list is every booking whose trip is in a date range
      (up to 92 days, the next 30 by default) with the calendar's service and status filters and
      a search by guest name, phone, email or reference, 25 a page. The list API takes `page`,
      `pageSize` (up to 100, with `total` in the answer), `q`, and several statuses
      comma-separated; without `page` it answers as before.
- [x] Service limit per business (2026-12-19, owner decision for the pilot): each business may
      have `organization.serviceLimit` drafts and published services, 5 by default (50 since
      2026-12-27, owner decision, and stated in the public plans); archived
      ones do not count. Creating a service and publishing an archived one again are refused
      at the limit (409), under the same per-organization lock as the 200 ceiling, which stays
      and still counts archived services. Only the operator command `org:set-service-limit`
      changes it (0 to 200; lowering it removes nothing). The services list returns
      `serviceLimit`.
- [ ] Second slice: shared resources (boats, vans, guides).
- [ ] Run 5–8 pilot interviews and revise these defaults where the answers differ.

## References

- SAD §3.3, §5.1, §11, §18, §22
- FareHarbor resources, Bókun private tours and deposits, Checkfront public and private boat
  tours, Rezdy price options (vendor documentation, consulted 2026-12-06)
- PRODUCT_BRIEF.md, OPEN_DECISIONS.md (PD-001, PD-002, PD-003)
- ADR-0001, ADR-0002
