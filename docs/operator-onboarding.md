# Setting up a pilot business on Kumpas

For the Kumpas operator (you), setting up a tour or activity business for the pilot. Follow it in
order; each business takes about an hour, most of it spent with the owner on their trips.

Sign-up is invite-only (ADR-0009, ADR-0012): you create each business and its owner; the owner
then sets up their trips and invites their team.

## 1. Before you start

Collect from the business:

- Business name, as guests should see it.
- Owner's full name and email address (the one they will sign in with; a Gmail address also
  allows "Continue with Google").
- Their trips: name, duration, prices (adult, child, infant, private), fees (included or paid on
  the day), whether a trip is booked at once or **on request**, and the usual departure times and
  seats.
- Contact phone and email for guests, location, Facebook page, and booking policies (cancellation,
  weather, what to bring).

Check on your side:

- You can run the commands below. Each is shown twice: **locally** with `pnpm` from the
  repository (against the database in your `.env`), and **in production** on the server, from
  `/opt/kumpas`, inside the running API container (`deploy/README.md`). Every command takes
  `--help`.
- The test email delivers, so the invitation will arrive:

  ```sh
  # Locally
  pnpm --filter @agova/api email:test --to <your address>
  # In production
  docker compose --env-file .env.production exec api node dist/email-test.js --to <your address>
  ```

## 2. Create the business and invite the owner

```sh
# Locally
pnpm --filter @agova/api org:create \
  --name "El Nido Island Tours" \
  --owner-email owner@example.com \
  --owner-name "Ana Reyes"

# In production
docker compose --env-file .env.production exec api node dist/org-create.js \
  --name "El Nido Island Tours" \
  --owner-email owner@example.com \
  --owner-name "Ana Reyes"
```

- `--owner-name` is needed when the owner has no Kumpas account yet: they get an invitation email
  naming the business. Leave it out if they already have an account.
- The timezone defaults to `Asia/Manila` and the currency to PHP; set `--timezone` or
  `--currency` only for a business elsewhere.
- The public booking page is `/b/<address>`, made from the name (for example
  `/b/el-nido-island-tours`, with `-2` if taken). Give `--slug <address>` to choose it.
- The command does not check whether the name looks like Kumpas (only owners renaming are
  refused): do not create a business with a name that could pass for Kumpas.
- The command prints the organization id: note it with the business's details.
- Every new business starts on the **Booking page and widget** plan. To give it a website, switch
  it to **Website** now (section 8).
- Every new business may have **5 services** (drafts and published; archived ones do not count).
  To give one more or fewer, see section 9.

To change the address later (old links stop working):

```sh
# Locally
pnpm --filter @agova/api org:set-slug --organization <organization id> --slug <new-address>
# In production
docker compose --env-file .env.production exec api node dist/org-set-slug.js --organization <organization id> --slug <new-address>
```

## 3. The owner signs in

- The owner opens the invitation email and chooses a password (or continues with Google). The
  link expires after 72 hours; to send a new one:

  ```sh
  # Locally
  pnpm --filter @agova/api user:create --resend --email owner@example.com
  # In production
  docker compose --env-file .env.production exec api node dist/create-user.js --resend --email owner@example.com
  ```

- Not in their inbox: check spam, then that the address was typed right.
- After signing in they land straight in their business.

## 4. Set up the business with the owner

Do this together, on a call or in person. All of it happens in the app; the owner (or an admin)
can change any of it later.

1. **Business details:** contact phone and email, slogan, description, location, Facebook and
   other links, and booking policies. These show on the booking page and in guests' emails. On
   the Booking page and widget plan it is its own sidebar item; on the Website plan it is the
   **Business details** tab of **Website**.
2. **Services:** one per trip, with prices, fees, and confirmation (instant or on request). Leave
   **Deposit** empty for the pilot (see section 6). **Publish** each one; drafts are not shown to
   guests. Descriptions, photos, itineraries and what is included come with the Website plan
   (section 8).
3. **When it runs:** on each service, its departure periods (such as Morning at 08:00), the days
   of the week it runs and the seats per departure. Close the dates it does not run on the
   service's page; **Departures** shows every trip's dates and seats.
4. **Website** (Website plan only): the owner fills in the website from its ready design, checks
   it with **Preview draft**, then **Publish website**.
5. **Members:** the owner invites admins and staff by email. Admins manage trips and settings;
   staff take bookings and record payments.

## 5. Check it works, then hand over

1. Open the booking page from the business's **Overview** (copy the address there) on a phone.
2. Make a test booking as a guest with your own email: you get the confirmation email, and the
   owner and admins get "New online booking".
3. If they have an on-request trip, send a test request and have the owner approve it from
   **Bookings**; you get the answer by email.
4. Cancel the test bookings from their booking pages in **Bookings**.
5. Show the owner the **Bookings** day list and month calendar, how to add a phone or walk-in
   booking, and how to record a cash, GCash, Maya or bank-transfer payment.
6. The owner shares the booking page address: Facebook page, Messenger and WhatsApp replies,
   their bio.

## 6. Online deposits: not yet

Online deposits through PayMongo stay off during the pilot: PayMongo's terms for platforms are
not confirmed (ADR-0005, proposed change), and a production server refuses test keys. Guests
book and pay on the day; staff record payments. Do not ask owners for their PayMongo keys.

## 7. Support during the pilot

- Owners contact you directly; keep their organization id with their details.
- A guest asking about a booking: the business answers; Kumpas shows the guest only their
  booking page.
- Lost access: the owner uses "Forgot password" on the sign-in page; an invitation that expired
  is re-sent with `user:create --resend` (section 3).
- A member who left: the owner or an admin removes them in **Members**; their sign-in stays, but
  they can no longer open the business.
- Write down what owners ask for and what confuses them: it feeds the pilot interviews and
  pricing (PD-008, PD-011).

## 8. Plans: Booking page and widget, or Website

Each business is on one of two plans (ADR-0017). Nothing is billed during the pilot (PD-008), and
only you switch plans: owners cannot.

| | Booking page and widget | Website |
|---|---|---|
| Booking page at `/b/<address>` and the Book button widget | Yes | Yes |
| A website from a ready design, at the same address | No | Yes, once the owner publishes it |
| Trip descriptions, photos, itineraries and what is included | Not shown, and cannot be edited | Yes |
| Sidebar | **Business details** | **Website** (with a Business details tab) |

A new business starts on **Booking page and widget**.

### Switching a business's plan

Use the organization id that `org:create` printed:

```sh
# Locally: to the Website plan, then back to Booking page and widget
pnpm --filter @agova/api org:set-plan --organization <organization id> --plan website
pnpm --filter @agova/api org:set-plan --organization <organization id> --plan booking-page

# In production
docker compose --env-file .env.production exec api node dist/org-set-plan.js --organization <organization id> --plan website
docker compose --env-file .env.production exec api node dist/org-set-plan.js --organization <organization id> --plan booking-page
```

It prints, for example, `"El Nido Island Tours" is now on the Website plan.` The owner sees the
change the next time a page loads.

### When a business requests access

The form at `/request-access` is emailed to `CONTACT_EMAIL` with the subject "Access request:"
and the business's name. Kumpas saves nothing: that email is the only copy, so keep it until the
business is set up. Reply to it to reach the person. The booking page link they ask for is not
checked by the form; if it is taken, suggest another. Then create the business as described above,
with the plan, link and sign-in email from the request.

The API sends at most 40 of these emails a day, and takes 10 tries an hour from one connection.
Without `CONTACT_EMAIL` on the server, the page says requests are not open yet.

### When an owner asks for a website

On the Booking page and widget plan, the owner and admins see a **Request a website** button
(under **Business details**, and in the locked website editor). It opens an email to the address
in `CONTACT_EMAIL`, naming the business and its organization id. Nothing is stored in Kumpas: the
email is the request. Without `CONTACT_EMAIL` set on the server, the button says "contact details
coming soon" instead.

When you get one:

1. Check the organization id in the email against your notes.
2. Switch the business to `--plan website` (above).
3. Reply to the owner: **Website** is now in their sidebar. They fill it in, preview it, and
   publish it; nothing shows to guests until they do.

### When a business adds its own domain

On the Website plan, the owner adds it on the **Domain** tab of the Website page. You are emailed at
`CONTACT_EMAIL` once its records are right ("Domain ready to set up"). Run the command in that
email on the server; deploy/README.md, "Businesses' own domains", has the details. The owner is
emailed when it is live. If the owner needs help with the records, the tab shows which one is wrong
and what it says now. Never ask them to change their email (MX) records.

### What a switch changes

- **To Website:** the owner and admins can build and publish a website, and add descriptions,
  photos, itineraries and inclusions to their trips. Anything saved before (a website draft, trip
  descriptions or photos) comes back. A website they had published before is not shown again
  until they publish it again.
- **Back to Booking page and widget:** a published website comes down at once, and
  `/b/<address>` shows the trip list again. The website draft and the trips' descriptions,
  photos and itineraries are kept, hidden from guests, for if the business moves back. A share
  image already posted may show the old picture for up to an hour.
- **Own domain:** back on Booking page and widget, it sends guests to `/b/<address>` and is no
  longer checked. It works again if the business returns to Website.
- Bookings, services, departures, members and payments do not change either way.

Tell the owner before you move them back: guests lose the website immediately.

## 9. How many services a business may have

Each business may have **50 services** (owner decision, 2026-12-27; 5 before), as the plans on
the home and pricing pages say. Drafts and
published services count; archived ones do not, so archiving a trip frees a place. At the limit,
**New service** is greyed out on the Services page with an explanation, and the API refuses a
new service or publishing an archived one again. The Services page shows, for example,
"3 of 50 services".

To give one business more (or fewer), with the organization id:

```sh
# Locally
pnpm --filter @agova/api org:set-service-limit --organization <organization id> --limit 80
# In production
docker compose --env-file .env.production exec api node dist/org-set-service-limit.js --organization <organization id> --limit 80
```

It prints, for example, `"El Nido Island Tours" may now have 80 services (drafts and published);
it has 50.` The limit is 0 to 200. Lowering it below what a business has removes nothing: its
services stay, and it adds none until it is under the limit again.
