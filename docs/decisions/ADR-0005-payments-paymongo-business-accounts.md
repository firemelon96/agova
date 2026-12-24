# ADR-0005: Online payments through each business's own PayMongo account

- Status: Accepted
- Date: 2026-12-07
- Decision owner: Product owner (PD-005, PD-006)

## Context

ADR-0004 slice 3 adds online payment. PD-004 is decided: each service may ask for a deposit
(1–100% of the price; 100 is full payment), paid online when booking, and the rest is paid on the
day. PD-003 is decided too: a booking that needs payment holds its seats for 15 minutes until the
gateway confirms. Two decisions were open:

- PD-005, the first gateway: Xendit or PayMongo.
- PD-006, who owns the merchant account. SAD §12.1 recommends that each business operates its own
  account. AGOVA should not collect guests' money in a platform account and pass it on.

SAD §12.3 and §12.4 say what an adapter must do: hosted checkout, webhook signatures checked,
each event processed once, reconciliation with the gateway, and a browser redirect never treated
as proof of payment (CLAUDE.md rules 6 and 7).

## Decision drivers

- Guests' money goes straight to the business (PD-006, SAD §12.1). AGOVA never holds funds or
  card data (CLAUDE.md rule 8).
- Philippine methods first: GCash, Maya, cards, online banking.
- Signed, verifiable webhooks.
- No new service for the pilot. One VPS is the hosting baseline (PD-007).
- The business's secret key never passes through the operator or a chat.

## Options considered

### Option A: PayMongo, with each business's own account (selected)

Each business has a PayMongo account. AGOVA uses its keys to create hosted Checkout Sessions and to
register a webhook. Webhooks carry an HMAC signature in the `Paymongo-Signature` header.

Benefits:
- Money goes straight to the business.
- Hosted checkout covers the local methods.
- Webhooks are signed.

Trade-offs:
- AGOVA stores each business's secret key, encrypted.
- PayMongo's terms for a platform using a merchant's keys must be confirmed before going live.

### Option B: Xendit xenPlatform, with sub-accounts under an AGOVA master account

Benefits:
- One master account to integrate.
- Webhook routing can be shared.

Trade-offs:
- It needs a platform agreement with Xendit.
- In the Philippines, cards on sub-accounts AGOVA owns need verification.
- Guests would see AGOVA's registered name, not the business's.
- Webhooks are checked with a callback token, not a signature.

### Option C: Choose later, building the provider-neutral parts first

Benefits:
- Nothing tied to a provider yet.

Trade-offs:
- No real payments for the pilot until a later decision.

## Decision

1. **Gateway:** PayMongo is the first gateway (PD-005).
2. **Account ownership:** each business uses its own PayMongo account (PD-006).
   - **Connecting:** the organization's owner connects it on a Payments settings page, with a new
     owner-only permission. The API checks the keys with PayMongo before saving them.
   - **Storage:** the secret key and the webhook signing secret are stored encrypted (AES-256-GCM
     under a new `PAYMENT_KEYS_SECRET`). The API returns only the key's last 4 characters, and
     never logs the key.
   - **Mode:** test or live comes from the key's prefix.
3. **Webhook:** AGOVA registers it through PayMongo's API at
   `/api/v1/webhooks/paymongo/<organizationId>`.
   - **One address per connection (2026-12-18, security review):** since then the address ends in
     a random token, `/api/v1/webhooks/paymongo/<organizationId>/<token>` (`webhookToken`, 24
     random bytes), new at each connect. PayMongo keeps one webhook per address, disabled ones
     included, and cannot delete one, so reusing the address made reconnecting fail
     (`resource_exists`), and taking the old webhook over would have kept its signing secret
     forever: replacing the keys would no longer lock out someone who had read it. Only the
     current connection's address is accepted; a connection made before keeps the address
     without a token until it reconnects. Changes of one organization's account run one at a time
     in the API process (one process in the pilot, ADR-0008). Every connect leaves a disabled
     webhook on the account; whether PayMongo caps them, and how its list pages past 100, is not
     confirmed.
   - **Signature:** each organization's own secret checks the signature, against the raw body and
     in constant time. Old timestamps are not refused (changed in part 5, see below): the event
     id stored once is the replay guard.
   - **Events:** each event id is stored once (`webhook_event`), so a repeated or replayed event
     changes nothing.
4. **Booking with a deposit:**
   - **Hold:** a guest booking for a service with a deposit is `PENDING` and holds its seats for
     15 minutes, through the same guarded seat update as every booking.
   - **Payment:** the API creates a `PENDING` gateway payment and a PayMongo Checkout Session.
   - **Deposit amount:** the deposit is the percentage of the price, rounded up to the centavo.
     Fees paid on the day are not part of it. It is kept on the booking (`depositAmount`) when
     booked.
5. **Confirmation:** only the verified `checkout_session.payment.paid` webhook confirms a booking,
   and the amount and currency must match. In one transaction the payment becomes `SUCCEEDED` with
   its method and time, and the booking becomes `CONFIRMED`.
6. **Expiry:** expired holds are released inside the API.
   - **Schedule:** every minute, in a database transaction using `FOR UPDATE SKIP LOCKED`, which is
     safe with more than one instance.
   - **Order:** it asks PayMongo first. A paid checkout whose webhook is late is confirmed; an
     unpaid one is closed at PayMongo, marked `EXPIRED`, and its seats are returned.
   - **No Redis:** Redis and BullMQ wait until more background work needs them.
7. **Late payment:** a payment that arrives after its hold expired takes the seats again if they
   are free. Otherwise the booking stays `EXPIRED` and shows "Refund due".
8. **Refunds:** for now they are made in the PayMongo dashboard and recorded in AGOVA as manual
   refunds. Gateway payments cannot be voided in AGOVA.
9. **No deposit without PayMongo:** a service with a deposit is not bookable online while the
   organization has no connected PayMongo account. The public page asks guests to contact the
   business.
10. **Deposit after a request is approved** (ADR-0004 decision 3; owner decisions, 2026-12-08):
    an on-request booking pays nothing when it is made. When staff approve it, the API opens the
    checkout for the deposit kept on the booking, then saves the approval and its `PENDING`
    attempt together; the hold moves to 24 hours later, never past the departure's start, and
    the attempt expires with it. The guest pays from their booking page. Confirmation, expiry and
    late payment then follow rules 5 to 7 unchanged. A request with a deposit needs online
    payments both when it is made and when it is approved (rule 9). It cannot be approved less
    than 60 minutes before the departure, which would leave too little time to pay (owner
    decision, 2026-12-08); staff decline it or contact the guest.

Data (migration `20261207150000_paymongo_gateway`):
- `service.depositPercent` and `booking.depositAmount`.
- Gateway payment attempts: `payment.method` and `receivedAt` are empty only until paid, with new
  `checkoutUrl` and `expiresAt`, and a unique `(provider, providerReference)`.
- The `PAYMONGO` provider and the `CARD` method.
- The `organization_gateway` and `webhook_event` tables.
- Database checks for each rule.

## Consequences

### Positive

- Guests pay into the business's own account; AGOVA never holds funds.
- Bookings are confirmed only by verified notifications; holds can never oversell.
- No new service or dependency (plain `fetch` and `node:crypto` in `packages/payments`).

### Negative / trade-offs

- AGOVA holds encrypted secret keys. Losing or changing `PAYMENT_KEYS_SECRET` means every owner
  reconnects.
- Webhooks need a public HTTPS address, which depends on hosting (PD-007). Until then, real
  sandbox tests need a tunnel; automated tests simulate PayMongo.
- Refunds are manual for now.
- The booking link, with its token, is sent to PayMongo as the return address. PayMongo is the
  payment processor and the link is view only, so this is accepted.

### Risks

- PayMongo's terms for platforms using a merchant's keys are not confirmed. Confirm before going
  live.
- Holds are released only while the API runs. After downtime they are released on the next run:
  seats stay blocked for longer, but nothing is oversold.

## Follow-up actions

- [x] Part 1 (2026-12-07): the migration, the shared contracts (`PAYMONGO` provider, `CARD` method,
      payments not yet made have no method or time), and this ADR.
- [x] Part 2 (2026-12-07): `packages/payments` (provider-neutral contract, the PayMongo adapter on
      plain `fetch`, AES-256-GCM sealing with a key derived from `PAYMENT_KEYS_SECRET` and the
      organization and column as context), and `GET`, `PUT`, `DELETE
      /api/v1/organizations/:id/payment-gateway` for the owner only (`gateway:manage`). Connecting
      needs a sign-in within 15 minutes, is limited to 10 per owner per hour, checks the keys with
      PayMongo, registers the webhook at `<WEBHOOK_BASE_URL>/api/v1/webhooks/paymongo/<id>`
      (with the connection's token since 2026-12-18, decision 3), and
      disables the previous account's webhook and leftovers. Without `PAYMENT_KEYS_SECRET`
      payments are off (503). Disconnecting deletes the keys and disables the webhook when it
      can. PayMongo's POSTs carry no `Origin` or cookie, so the API's trusted-origin check lets
      them through; part 5 must read the raw body before `express.json()` for the signature.
- [x] Owner decisions (2026-12-07), built as one follow-up slice (all done 2026-12-08):
      - **Unpaid holds:** together they take at most half of a departure's seats (rounded up);
        the rest is for paid and staff bookings. A party larger than what is left for holds is
        asked to contact the business. Chosen over one hold per phone number (easy to get around)
        and a party-size cap. **Done (2026-12-08):** checked before a checkout opens (a refused
        guest leaves none behind) and again in the transaction that takes the seats, after the
        guarded update has locked the departure, so holds booked at the same moment cannot pass
        the limit together. The guest is told how many seats can still be booked online, or to
        try again later. Paid bookings, bookings without a deposit, staff bookings and late
        payments taking their seats again are not limited. Known effect: a party larger than
        half the seats cannot book a deposit service online (the public page still shows every
        seat left). Security review (2026-12-08): race-free and no bypass found. Remaining, for an owner
        decision: one unpaid booking as large as the online share still blocks online deposit
        bookings on that departure for its 15 minutes (the cost of blocking is now half the
        seats, and staff seats stay free; decided and done 2026-12-08: after a hold ends unpaid,
        the same phone number (last 10 digits) or email cannot place another hold on that
        departure for 1 hour, checked before a checkout opens; "ended unpaid" is the hold
        sweep's EXPIRED change, so staff cancellations do not count; repeating the block then
        needs new contact details every 15 minutes, on top of 10 bookings per IP per 10
        minutes. Chosen over a shorter hold for large parties. Security review (2026-12-08): no
        High or Medium. Known limits: contact details are not verified, so new ones (no email,
        plus-addressing, another number) get around it: it slows a repeat guest down, it does not
        stop one; it looks only at holds that ended, not several open at once (those stay within
        the shared limit); it is checked before the checkout, not again in the transaction; a
        shared family phone is refused for the hour (the message points to the business); the
        refusal tells whoever types a phone number or email that it had an unpaid hold on that
        departure in the last hour, and a wrong guess opens a real hold, which makes probing
        costly); the public page does not say when only staff can
        book (done 2026-12-08: each public departure carries `onlineSeatsLeft`, from the
        rule that refuses a booking; the page says "8 seats left · 3 can be booked online now",
        or "Contact the business to book" without a Book button when none can, and the booking
        form names the online limit; checked in headless Chrome, desktop and mobile); a hold kept past its end (PayMongo unreachable, an amount mismatch) still counts (decided 2026-12-08, owner, as recommended: it may be paid, so its seats stay with that guest; it only limits new unpaid holds, which cannot open while PayMongo is unreachable anyway; staff can cancel an amount mismatch to free its seats; not counting it would let unpaid holds pass half the seats during an outage).
        Accepted: the refusal says how many seats are left for holds, so the total held can be
        inferred, never who holds them.
      - **Test keys in production:** refused; production accepts live keys only. **Done
        (2026-12-08):** `liveKeysOnly` is on when `NODE_ENV=production`. Connecting test keys is
        refused (400) before PayMongo is called, so nothing is registered on the account; a test
        account already stored on such a server (copied from another one) takes no deposits:
        its deposit services are not bookable online. The Payments page asks for live keys
        there (`testKeysAllowed` in the gateway answer). Development and tests keep test keys.
        Security review (2026-12-08), fixed: a stored test account's webhook events are answered
        but never applied (`webhook.test_account_refused`), and the hold sweep still closes its
        checkouts but does not settle one found paid: the hold ends unpaid
        (`hold.test_payment_ignored`, `checkout.test_payment_ignored`). The mode now comes from
        the adapter's own key rule, and the startup log says whether the rule is on. Open: the
        rule depends on `NODE_ENV=production`, which defaults to development when unset (the
        Docker images set it; a deployment without them must too, ADR-0009 checklist). No opt-out (owner decision, 2026-12-08): a production server always takes live keys only; test payments are tried with `pnpm dev`.
      - **Gateway changes:** connecting, replacing or disconnecting PayMongo emails the owner and
        admins (verified addresses) with what changed, when, by whom and the key's last 4
        characters, and is kept as a durable record. **Done (2026-12-08):** `gateway_change`
        (migration `20261208100000_gateway_change`) keeps each change: connected, replaced or
        disconnected, the mode, the secret key's last 4 characters (and the replaced key's),
        who and their name then, and when; database checks allow only last-4 values and a
        previous key only on a replacement. It is written in the same transaction as the
        change, so neither is saved without the other. After the answer, a plain-text email goes
        to the owner and admins with a verified address: who changed what and when (in the
        organization's timezone), the last 4 characters only, and what to do if unexpected
        (contact the owner; the owner resets their password, which signs out every session).
        Best effort: a failed email is logged and never undoes the change. No page shows the
        record yet. Security review (2026-12-08), fixed: changes of one organization's account are
        serialized (the organization row is locked), so each record names the account it
        replaced; no recipient (no verified owner or admin) is logged as an error; the email
        tells the owner to connect their own keys again or disconnect. Open, for owner
        decisions: the owner can remove or demote admins silently and without a recent sign-in,
        so a stolen password can make the owner the only one warned (decided and done
        2026-12-08: removing or demoting an admin needs a recent sign-in, and the admin is
        emailed; see ADR-0012); the email is sent once,
        from memory (lost on a crash or provider outage; a durable outbox would retry it;
        decided and done 2026-12-08: the security warnings, the PayMongo change emails and the
        admin removed or demoted email, are saved in `email_outbox` in the same transaction as
        the change, sent at once after the answer, then retried by a loop inside the API every
        minute (1, 5, 15, 30 minutes, then hourly) for 24 hours, then given up with an error log;
        400 and 422 from Resend give up at once. A claim moves the next attempt 2 minutes ahead
        (`FOR UPDATE SKIP LOCKED`), so instances never send one email together, and the row id
        is Resend's `Idempotency-Key`, so a retry after a crash does not send twice. Sent rows
        are deleted after 7 days, given-up rows after 30. Other emails are unchanged; migration
        `20261208120000_email_outbox`. Security review (2026-12-08), fixed: the loop claims one
        email at a time, so a lease always outlasts its send; emails older than 24 hours are
        never sent (after downtime Resend may have forgotten their key) but given up with an
        error log; shutdown stops between emails. Accepted: a 409 for a changed payload (for
        example after `EMAIL_FROM` changes) is retried until the window ends; deleting an
        organization deletes its unsent warnings; the address check matches Zod's `z.email()`,
        which Better Auth uses, so no account's address can block a change);
        disconnecting needs no recent sign-in (decided 2026-12-08: it needs one, like
        connecting; done 2026-12-08: a session older than 15 minutes gets 403 `REAUTH_REQUIRED`
        before anything changes, and the disconnect dialog offers sign out and sign in again;
        checked in headless Chrome, desktop and mobile); there is no AGOVA support contact to name
        yet (decided 2026-12-08, owner: a setting, `SUPPORT_CONTACT_NAME` and
        `SUPPORT_CONTACT_EMAIL`, set to the owner's own address for now and kept out of the
        repository; done 2026-12-08: the PayMongo change, admin change and ownership transfer
        emails end with "If you need help, contact AGOVA support: <name> (<email>)."; without
        the settings the line is left out; both or neither, one line, a valid address).
      - **After an ownership transfer:** payments keep working; the new owner is told on the
        overview and Payments page that the account was connected by someone else, with Replace
        keys, and the transfer dialog warns about it. **Done (2026-12-08):** the gateway answer
        carries `connectedByYou` (whether the person asking connected the account); the overview
        and Payments page show the notice, with a link to Payments, to an owner who did not
        connect it; the transfer dialog says deposits keep going to the account connected now.
        Checked in headless Chrome, desktop and mobile.
- [x] From the part 2 security review (decided and done above, except the accepted items):
      - Tell the owner and admins by email when PayMongo is connected, replaced or disconnected
        (a phished password plus a fresh sign-in can swap the account; only logs recorded it),
        and keep a durable record of the change. Done 2026-12-08.
      - After an ownership transfer, the account stays the previous owner's: decided above (prompt
        the new owner; done 2026-12-08).
      - TEST keys are accepted in production: decided above (refused; done 2026-12-08). Part 5
        rejects events whose `livemode` does not match the stored mode either way.
      - Known and accepted: the connect limit is in memory (single instance); an interrupted
        connect can leave an unused webhook on the PayMongo account (its events fail
        verification); changing `PAYMENT_KEYS_SECRET` disconnects everyone (no key rotation yet).
- [x] Part 3 (2026-12-07): `depositPercent` (1–100, or none) in the services API, the service form
      and the staff details; the public catalog shows it and a `bookableOnline` flag decided by
      the API. Until checkout opens (part 4), a service with a deposit is not bookable online:
      the page asks guests to contact the business, and the guest booking refuses it (409) under
      the service lock. Staff bookings are unchanged: the deposit applies to online bookings.
- [x] Part 4 (2026-12-07): guest checkout, API only.
      - **Order:** the deposit is worked out and the seats checked (read only), then the PayMongo
        Checkout Session is opened, then one transaction saves the `PENDING` booking (15-minute
        hold, `depositAmount`) with a `PENDING` gateway payment pointing at the session. So
        nothing is held while PayMongo is down (503, retry with the same key works), and a
        booking never exists without its checkout.
      - **Under the service lock** the deposit is checked again: a price changed meanwhile, or a
        deposit added, refuses the booking (409) and the opened session is expired.
      - **Bookable online** only with `PAYMENT_KEYS_SECRET`, a connected account and pesos
        (PayMongo takes PHP only). Refused keys or a refused session: "contact the business".
      - **Guest view:** a `deposit` block (amount, paid, pay link while the hold lasts). The
        checkout returns the guest to their booking link; that proves nothing (part 5 confirms).
      - **Methods offered:** card, GCash, Maya, QR Ph; to verify with test keys.
      - **The business email** waits for confirmation (part 5); a free booking (price 0) of a
        deposit service confirms at once. Staff bookings take no deposit.
      - **For part 6:** PayMongo sessions never expire by themselves; AGOVA must expire them when
        the hold ends. A session whose booking failed to save is expired at once (logged if
        PayMongo refuses).
      - **Security review (2026-12-07), fixed:** staff cancelling a `PENDING` booking closes its
        gateway attempt (`CANCELLED`); a checkout is expired only if no saved payment points at
        it (a lost commit answer keeps it open); each payment attempt has its own idempotency
        key.
      - **Open, owner decision:** one guest request may hold every seat of a departure for 15
        minutes without paying (rate limits only: 10 bookings per IP per 10 minutes). Options: a
        party size cap for online bookings, or a limit of pending holds per departure or
        organization. Deposit services must not be offered in any shared environment before
        part 6 releases holds.
      - **Part 5 must:** find the organization from the webhook path and its secret, never from
        metadata; find the payment by `(provider, providerReference)` within that organization;
        check amount, currency and `livemode`; handle a payment for a `CANCELLED` or `EXPIRED`
        booking as late (refund due, never a silent confirmation).
      - **Part 6 must:** ask PayMongo first, expire the session before releasing seats, close
        the pending payment, also expire sessions of cancelled attempts, and lock rows (`FOR
        UPDATE SKIP LOCKED`) so the sweep and a webhook never act on one booking together. A
        failed abandon is only logged today; the sweep cannot see it (no row).
      - **To verify with test keys:** PayMongo's minimum amount (a tiny deposit may be refused:
        guests then see "contact the business") and the methods enabled on the account.
- [x] Part 5 (2026-12-07): webhooks at `POST /api/v1/webhooks/paymongo/<organizationId>`, read as
      raw bytes before `express.json()` (256 KB at most).
      - **Trust:** the organization comes from the path and is proven by its own webhook secret;
        the payment is found by the checkout session id within that organization. The event's
        metadata is never read. A test event for a live account (or the reverse) is answered 200
        and not stored.
      - **Signature:** both forms PayMongo's documentation shows are accepted: a bare hex
        HMAC-SHA256 of the raw body, and `t=…,te=…,li=…` over `<t>.<raw body>` (`te` compared
        for a test account, `li` for a live one). **Changed from the decision above:** old
        timestamps are not refused, because PayMongo's retries (up to 12) may carry the original
        timestamp and refusing them could lose a payment. Replays change nothing: the event id is
        stored once and a payment becomes `SUCCEEDED` once. The `Paymongo-Signature` header is
        redacted from logs.
      - **In one transaction:** the event id is stored once per organization (a repeat answers
        200 and stops; two organizations on one PayMongo account each handle it), the
        booking is locked, then the payment; the amount and currency must match, else nothing
        changes and it is logged as an error for staff. The payment becomes `SUCCEEDED` (method,
        time, PayMongo payment id). `PENDING` → `CONFIRMED`. `EXPIRED` → seats taken again if
        free (`CONFIRMED`, with a history reason; a private trip only while the departure is empty, and
        it becomes private again), otherwise it stays expired and the money shows
        as owed back (`OVERPAID`). `CANCELLED` stays cancelled, money owed back. Logged as
        errors so staff can refund; there is no refund action through PayMongo yet.
      - **Answers:** 200 once handled or deliberately ignored, and also for a signed body AGOVA
        cannot read (logged as an error: a retry brings the same bytes, and PayMongo disables a
        webhook after three events exhaust their retries); 401 a bad signature or an
        organization without PayMongo, alike; 404 a malformed address; 503 payments off on this
        server. Only fields AGOVA uses are checked strictly; an unreadable payment entry is
        skipped. No rate limit: a 429 to PayMongo's own addresses risks the same disabling.
      - **The business email** is sent on confirmation (also a late one), after the answer, once.
      - **Checked** through the web proxy on side ports with a PayMongo stand-in: the body
        arrives byte for byte, both forms verify, a tampered body is refused, one email.
      - **Security review (2026-12-07), fixed:** events were stored once across organizations,
        so one organization on a shared PayMongo account could swallow another's payment (now
        per organization, migration `20261207180000_webhook_event_per_organization`); a late
        private trip did not become private again; a signed but unreadable event answered 400.
      - **Part 6 must also** be the backstop for every webhook that never arrives (disabled
        webhook, a run of 500s, retries signed with the previous secret after the owner
        reconnects): before releasing a hold, ask PayMongo whether its checkout was paid.
      - **To verify with test keys:** the signature form PayMongo actually sends, the event's
        shape (`data.attributes.data` is the checkout session with its `payments`), and whether
        one account sends the same event id to each of its webhooks.
- [x] Part 6 (2026-12-07): expiry of holds, every minute inside the API (`payments/holds.ts`,
      started by the server; no Redis).
      - **Per ended hold**, one transaction locks the booking (`FOR UPDATE SKIP LOCKED`, status
        and end time checked again) while PayMongo is asked, so two instances, or a sweep and a
        webhook, never settle one booking at once.
      - **PayMongo first:** the checkout is closed (expired) at PayMongo. PayMongo refuses to
        close a paid checkout; AGOVA then reads it, and a paid one confirms the booking exactly
        as its webhook would (shared `payments/settle.ts`, the business emailed once). A refused
        checkout that is still active (a payment under way) keeps the hold; only one PayMongo
        reports expired counts as closed. This is
        the backstop for webhooks that never arrive. Only a closed, unpaid checkout releases the
        hold: the booking becomes `EXPIRED` (history reason, `seatsHeld` kept for a late
        payment), its seats go back, the attempt becomes `EXPIRED`.
      - **PayMongo unreachable:** the hold is kept and asked again next minute. A kept hold
        moves behind the others, and a run stops taking new items after 45 seconds (and at
        shutdown), so stuck holds never block the rest.
      - **No way to ask** (account disconnected, keys revoked or unreadable, another account
        connected since so PayMongo no longer knows the checkout, payments off on the server):
        the hold is released anyway and logged as an error; a payment made anyway
        arrives as a late payment (part 5) if its webhook still can.
      - **Checkouts of ended attempts** (a cancelled booking, a release that could not close its
        checkout) are closed too. `checkoutUrl` is cleared once a checkout is known closed at
        PayMongo, so a set one on an ended attempt means "still to close". One that cannot be
        closed is logged for staff and no longer retried. A paid one is recorded (money owed
        back on a cancelled booking).
      - **Adapter:** `getCheckout` (`GET /v1/checkout_sessions/:id`), with the checkout's state.
      - **Security review (2026-12-07), fixed:** a hold stuck forever after the owner connected
        another account; a refused checkout without a paid payment treated as closed; stuck
        holds blocking newer ones; shutdown waiting for a whole run. Test fakes now give each
        run its own checkout ids (parallel test files could collide).
      - **Known gaps:** a checkout paid with an amount AGOVA did not ask for (it sets the amount,
        so this should not happen) stays `PENDING` with its seats and is logged as an error each
        minute until staff act. When the owner connects another account, checkouts guests still
        have open on the old account can be paid with no webhook to tell AGOVA; closing them
        with the old key before replacing it is a follow-up. A webhook waiting on a booking the
        sweep holds may time out and is retried by PayMongo.
      - **Checked** in the built server with a PayMongo stand-in: a hold whose end passed was
        released within a minute, its checkout closed first.
- [x] Part 7 (2026-12-07): web pages.
      - **Guest form:** for a service with a deposit, the deposit now and the rest on the day
        (`depositFor`, the API's rule), "Book and pay deposit", then PayMongo's hosted page. The
        form's history entry becomes the booking link first, so "back" from PayMongo shows the
        booking instead of a new form that would hold more seats.
      - **Booking link:** the hold and a Pay deposit button while it lasts; "confirming" (the
        page refreshes itself every 10 seconds for 3 minutes, and at once when the tab is seen
        again) while PayMongo's webhook is on its way; then the deposit paid and the rest on the
        day. Expired and "contact the business about your deposit" (paid but no longer active)
        too. PayMongo returns the guest with `checkout=done`, which only changes the words
        ("confirming" rather than "pay"); only the webhook marks a deposit paid. Only an https
        page is ever opened as the place to pay.
      - **Payments (owner only, `gateway:manage`):** connect, replace and disconnect PayMongo; test
        mode is marked and explained; the secret key is a password field kept out of password
        managers and never shown again (last 4 only); a sign-in-again path when the API asks
        for a recent sign-in.
      - **Staff:** a pending booking says it waits for its deposit and until when; online
        attempts show "Paid online" (method via PayMongo), "Waiting for payment", "Not paid in
        time" or "Not paid: booking cancelled"; money owed back shows as "Refund due".
      - **Checked** in headless Chrome, desktop and mobile, with a PayMongo stand-in (PayMongo's
        page answered inside Chrome): 28 checks, no CSP violations.
      - **Security review (2026-12-07), fixed:** back from PayMongo could book again; the guest
        saw no reference before paying; refresh load and hidden tabs; a guest back without
        paying lost the pay link; the secret key and password managers or an early submit.
        Recorded: PayMongo keeps the booking link (with its token) as the return address; the
        business sees the booking anyway.
- [x] Part 8 (2026-12-07): docs. ADR-0004 slice 3 ticked (with its gateway data item), the
      ADR-0009 production checklist extended for payments, PROGRESS, and a setup guide
      ([paymongo.md](../paymongo.md)): server settings, a tunnel and test keys for development,
      what to verify with real test keys, and going live.
- [x] First run with real PayMongo test keys (2026-12-07, owner, through an ngrok tunnel): keys
      connected and the webhook registered by AGOVA; three deposit bookings paid (card twice, QR
      Ph once) and confirmed; signatures verified, test mode matched, amounts and currency
      accepted. Found and fixed:
      - **A paid event without its payment.** One `checkout_session.payment.paid` event came
        with no paid payment in it (half the size of the others); the booking was confirmed 12
        minutes later by the hold sweep. The webhook now asks PayMongo for the checkout at once
        (`getCheckout`, the organization's own key, the event's checkout id) and confirms it
        when the answer shows the payment. A failure keeps the event as it came, logged
        (`webhook.checkout_read_failed`); the hold sweep still asks before releasing.
        Security review (2026-12-07), fixed: PayMongo is asked only for a new event naming a
        checkout the organization has an unpaid attempt for (a replayed or made-up signed event
        costs no call with the business's key), within 4 seconds; the webhook transaction limit
        went from 25 to 22 seconds so the answer reaches PayMongo within its 30.
      - **QR Ph** payments were recorded as `OTHER`: new method `QRPH` (migration
        `20261207220000_payment_method_qrph`), reported by the gateway only, like `CARD`; the two
        rows already recorded stay `OTHER`.
- [x] Second run with real test keys (2026-12-07, owner, after the fix above):
      - **Expiry:** an unpaid booking expired 6 seconds after its hold ended; its seats came
        back, its attempt became `EXPIRED`, and its checkout was closed at PayMongo.
      - **Late webhook:** with the tunnel down while paying (QR Ph), PayMongo retried, and the
        retry confirmed the booking 9 minutes after payment, before the hold ended. The hold
        sweep confirming a paid checkout was seen in the first run.
- [ ] Still to verify with test keys ([paymongo.md](../paymongo.md#3-what-to-check-with-real-test-keys)):
      back and cancel on PayMongo's page, and a phone (the app's address must then be the
      tunnel's: the API refuses writes from any other origin, and PayMongo returns guests to
      that address). Event ids across two businesses need a second organization on the same
      account. The owner tested PayMongo through an ngrok tunnel (reported 2026-12-24); which of
      these it covered was not recorded.
- [x] Owner decision before a shared environment: repeated unpaid holds can keep seats taken
      (a party-size cap, or a limit on pending holds per contact or address). Decided and done
      2026-12-08: the share for unpaid holds and the one-hour wait, above.
- [ ] Before going live: confirm PayMongo's platform terms, and give webhooks a public HTTPS
      address (PD-007). See the proposed change below; questions for PayMongo are drafted in
      [paymongo-platform-inquiry.md](../paymongo-platform-inquiry.md).

## Proposed change: PayMongo Platforms (linked accounts)

- Status: **Proposed** (2026-12-09), waiting for PayMongo's answers. Nothing is built; the key
  model above stays for test-mode demos until this is decided.

**Why.** Today each owner gives AGOVA their PayMongo secret key (stored encrypted). PayMongo's
Terms of Use (effective 2026-05-15) have a part titled "Platform Capability / Account Linking"
whose text we could not read, and PayMongo documents its own model for SaaS platforms: linked
accounts, where the platform calls the API with its **own** key and an `Account-ID` header, and
"child API keys are not shared". If merchants may not give their keys to a platform, the
operator, not AGOVA, would be in breach and could have their account frozen. A breach of AGOVA
today would also expose every connected business's master key.

**What would change.**

- Connecting: the owner gives the email of their PayMongo account; AGOVA sends a linking
  invitation (`POST /v2/linking_requests/invites`); the owner accepts in PayMongo and finishes
  activation; a `linking_request.accepted` webhook to an AGOVA-wide endpoint stores the
  operator's account id. The Payments page shows invited, linked, ready; unlinking replaces
  disconnecting, and the operator can also unlink from PayMongo.
- Calls: one AGOVA secret key (secret store, with a rotation procedure) plus `Account-ID` in the
  adapter; per-business keys are no longer stored.
- Data (one migration): `organization_gateway` drops the public key, encrypted secret key and
  last four; it gains the linked account id, link status and invited email. `gateway_change`
  records linking and unlinking. Existing connections are test-only and reconnect.
- Webhooks: payment webhooks are still registered per business, with `Account-ID`; their signing
  secrets probably stay encrypted with `PAYMENT_KEYS_SECRET`.
- Unchanged: deposits, holds, checkout order, the hold sweep, verified once-only webhooks, late
  payments, refunds owed, on-request approvals, guest pages, and the money going to the
  operator's own account (PD-006 still holds: the business's own account, linked instead of
  keyed).

**Trade-offs.** No merchant master keys in AGOVA, and operators can revoke access themselves;
but AGOVA's single key becomes the critical secret. AGOVA must be a registered business, apply
(PayMongo reviews in 3–7 business days) and agree a policy contract; there may be a monthly fee
per linked account (₱75 was seen in a search summary, not confirmed), which feeds PD-008.
Size: about two earlier payments parts (connection API and Payments page), plus the adapter,
migration, linking webhook, tests, security review and docs.

**To confirm with PayMongo before deciding.**

1. Whether a platform may use a merchant's own secret key (the current model) under the
   Platform Capability / Account Linking terms.
2. Whether existing merchant accounts can be linked, and whether payments and payouts settle
   entirely to the linked account.
3. Whether linking works in test mode.
4. Whether each linked account's webhook has its own signing secret.
5. Which actions a policy contract can grant (checkout sessions, reading payments, webhooks,
   later refunds), the price per linked account, and that a platform may take no fee.

Sources: [Terms of Use](https://paymongo.com/terms),
[Data Sharing Agreement](https://paymongo.com/data-sharing-agreement),
[PayMongo Platforms](https://www.paymongo.com/products/platform),
[linked accounts](https://docs.paymongo.com/docs/account-settings-linked-accounts),
[linked transactions](https://docs.paymongo.com/docs/account-settings-linked-transactions).

## References

- SAD §12 (payment architecture)
- ADR-0004 (booking architecture; slice 3), ADR-0012 (owner permissions)
- PayMongo: [Checkout API](https://developers.paymongo.com/docs/checkout-api),
  [Webhooks API](https://developers.paymongo.com/reference/webhooks),
  [webhook setup](https://docs.paymongo.com/docs/developer-tools-webhook-setup-management),
  [go-live checklist](https://docs.paymongo.com/docs/developer-tools-go-live-checklist)
- Xendit: [accepting payments for sub-accounts](https://docs.xendit.co/xenplatform/accept-payments)
