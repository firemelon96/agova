# ADR-0017: Business websites from a preset, with plans and domains

- Status: Accepted (own domains: approved 2026-12-31, built, deployed and tried on a live domain 2027-01-01)
- Date: 2026-12-12; decision 8 amended 2026-12-26 (no subdomains) and 2026-12-31
  (own domains restarted); decision 9 added 2026-12-31
- Decision owner: Product owner (decisions of 2026-12-12)

## Context

Kumpas gives each business a public booking page at `/b/<slug>`: its trips, trip pages and the
booking flow (ADR-0004 slice 2), filled from the "Public page" settings (ADR-0012). A business
with its own website adds the booking widget to it (ADR-0006).

Many pilot businesses have no website, only social media pages. The product owner asked
(2026-12-12) for owners and admins to build a website from a preset, publish it and get a link,
connect their own domain later, and for plans that separate "we have a website, give us the
widget" from "build our website".

This goes beyond the MVP scope in SAD v1.1 §3.2, and touches three open or sensitive areas:
hosting (PD-007; own domains need certificates issued per domain), pricing (PD-008; plans
without prices), and sign-in safety (ADR-0009 requires that nobody else controls a sibling
subdomain of the app's domain).

## Decision drivers

- Businesses without a website get a real one, with their trips live and bookable, nothing
  copied that can go stale.
- Booking stays one flow on one API (ADR-0006): the website adds pages, not booking rules.
- Content written by businesses is served to the public: it must never run as code, and the
  Content Security Policy stays as strict as it is (ADR-0009, review L3).
- Sign-in stays safe: business sites never share the app's registrable domain, and no sign-in
  cookie is ever set on a business's domain (ADR-0009).
- Ship within today's hosting; leave domains until hosting is decided.
- Few new dependencies; uploads only when approved (CLAUDE.md rule 13).

## Options considered

### The link given on publishing

- **A. `/b/<slug>`, the address the business already has.** Benefits: works on today's hosting;
  the widget, booking links and emails already use it. Trade-offs: the address carries Kumpas's
  domain and the `/b/` path.
- **B. A subdomain, `<slug>.<sites domain>`, on a registrable domain separate from the app's.**
  Benefits: a cleaner address; separate from the app, as ADR-0009 requires. Trade-offs: needs that
  domain bought, wildcard DNS and certificates, so it waits for hosting.
- **C. A subdomain of the app's own domain.** Rejected: businesses' sites would be siblings of
  the app, which ADR-0009 rules out.

### What a website may contain

- **A. Presets with fixed sections and a small set of choices.** Benefits: safe to serve, quick
  to fill in, consistent on phones. Trade-offs: less freedom.
- **B. A free-form builder (drag and drop, custom HTML, CSS or scripts).** Rejected for now:
  large scope, and custom code on public pages breaks the security drivers above.

### Plans while pricing is open (PD-008)

- **A. A plan setting per business, switched by the Kumpas team, no billing.**
- **B. Owners switch plans themselves.** Needs rules and billing first.
- **C. Websites for everyone during the pilot.** Leaves the plan question to pricing.

## Decision

Owner decisions, 2026-12-12:

1. **Who builds.** The owner and admins choose a preset, fill it in, preview it and publish it;
   staff see it read-only (as for "Public page", ADR-0012). On publishing they see the generated
   link. The API checks role and organization on every call.
2. **The link (option A).** A published website shows at `/b/<slug>`, in place of the trip
   list. Trip pages, booking, "find my booking", the widget and booking links are unchanged.
   Unpublished, `/b/<slug>` shows the trip list as today.
   *Amended 2026-12-12 (owner decision):* with a published website, the trip, booking and
   "find my booking" pages take the website's brand colour (buttons included), heading font,
   header and footer, and Kumpas's header and footer are hidden, so the guest stays on the
   business's site. The widget keeps its own look; unpublished, these pages are as before.
   *Amended 2026-12-13 (owner decision, from the wireframes):* on wide screens the hosted trip
   page, with or without a website, puts the trip's details beside a price card that stays in
   view, whose "See availability" button scrolls to the dates and start times below them. Phones
   and the widget keep one column. A photo collage above them waits on decision 5.
3. **Presets (option A).** One preset in the first release, with fixed sections that can be
   turned on or off: a cover with a headline, about, trips (read live from published trips),
   "what guests say" (quotes the business enters, shown as its own), FAQ, policies, and contact
   with a map link. A brand colour from a safe palette and a font pairing from a short list.
   Contact details and policies come from "Public page", so nothing is typed twice. No custom
   HTML, CSS or scripts; text is shown as text and links are checked. Each preset's content has
   a Zod schema in `packages/validation`; the API refuses anything else.
4. **Draft and published.** The site has a draft copy and a published copy. Saving changes the
   draft only; publishing copies the draft to the live site; unpublishing takes the site down
   and keeps both.
5. **Images later.** The first release has text and colour only. Uploads (logo, cover, gallery)
   are a later step with their own decision: storage service, file checks and limits.
   *Decided 2026-12-13 in [ADR-0018](ADR-0018-images-on-r2.md):* Cloudflare R2, uploads through
   the API; trip photos first, the website's logo, cover and about photo after. *Built
   2026-12-13:* the pictures follow decision 4: uploads change the draft, publishing shows them.
   *Amended 2026-12-13 (owner decision):* removing a picture is allowed on either plan, as
   unpublishing is. Off "Website", where the site is down, it leaves both copies and is deleted.
6. **Plans (option A).** Each business has a plan, "Booking page and widget" or "Website",
   switched by the Kumpas team; nothing is billed (PD-008 stays open, and this is not a price
   tier). Only "Website" can edit and publish a site. Every business keeps the basic booking
   page and the widget on either plan. The pricing page shows both plans without amounts,
   free during the pilot.
   *Amended 2026-12-15 (owner decisions):* the Kumpas team still switches plans. The owner and
   admins on "Booking page and widget" ask for a website with a "Request a website" email link
   to `CONTACT_EMAIL` (subject and body name the business and its id; no form, nothing stored;
   without the setting, "contact details coming soon"). The sidebar follows the plan: "Website"
   on the Website plan (the website and the business details); otherwise "Booking page" at
   `/o/<id>/public-page` (the business details, the page's link, where the Book buttons are, and
   the request), from which the locked website editor and its kept draft stay reachable.
   *Amended 2026-12-15 (owner decisions, later the same day):* a trip's content follows the plan,
   as the widget's does (ADR-0006 decision 3). Off "Website", the hosted pages, the widget and
   the share image show only what booking needs: no description, photos, itinerary or
   inclusions. The API refuses to write them (403), and refuses photo uploads and reordering.
   What was saved is kept and shows again on "Website"; saved photos can still be removed. A
   package made shorter drops saved itinerary days past its end, which the owner cannot see off
   the plan. The hosted booking page stays on both plans. The sidebar section "Booking page" is
   now "Business details": the details form and the request. The page's link is on the Overview,
   and each trip's Book button and link open in a dialog on its service page. Photo addresses
   already shared keep working, and a share image may stay cached for up to an hour after a
   switch.
7. **Switching back.** A business moved from "Website" to "Booking page and widget" loses its
   published site at once: `/b/<slug>` shows the trip list again. Its draft is kept, so moving
   back to "Website" lets it publish again.
8. **Domains (approved 2026-12-31; not built yet).**
   - **Amended 2026-12-26 (owner):** no subdomains. Every business keeps `/b/<slug>` (option A), and
     the next step is its own domain. This replaces "a subdomain per business on a separate sites
     domain (option B)" first: it is less to build, and no second domain has to be bought.
   - The business's own domain, new or one it already has, is pointed at Kumpas by DNS and checked
     with a token before it is used.
   - On business domains, the web app serves only the public pages and the public booking API;
     sign-in, the dashboard and `/api/auth` return 404, so no sign-in cookie is set there.
     Requests are routed by host in `proxy.ts`, with a short cache.
   - Certificates are issued only for domains Kumpas has verified: the reverse proxy asks the API
     before issuing one.
   - The API re-checks connected domains daily, inside the API like the hold sweep (ADR-0005);
     a domain that no longer points at Kumpas is switched off, so its address cannot be taken
     over. A domain is unique across businesses; the app's own domains cannot be added.
   - Pages name the main address as canonical for search engines.
   - **Amended 2026-12-31 (owner):** no longer waits for a pilot business to ask. The tours pilot
     does not depend on it. The owner approved these rules:
     - *Plan and roles.* The Website plan includes it. The owner and admins add and remove the
       domain; staff see it. Off the plan, the domain redirects to `/b/<slug>`.
     - *Which domain.* One the business buys from any registrar, or one it has; Kumpas sells none.
       A business that already has a website is told to use a part of its domain, such as
       `book.<domain>`: connecting the main domain would replace that website. Kumpas never asks
       for a change to email records.
     - *`www`.* Both forms work; the owner picks the main one and the other redirects to it.
     - *Addresses.* Without `/b/<slug>`: `/`, `/services/<id>`, `/book`, `/find`. `/b/<slug>` on
       Kumpas's domain keeps working and names the business's domain as canonical once it is live.
     - *Claims.* A domain is unique among verified ones only, so an unproven claim cannot keep the
       real owner out.
     - *Payments and emails.* PayMongo returns the guest to the domain they booked on. Links in
       emails stay on Kumpas's domain, so they work after a domain expires.
     - *Forged requests.* The API accepts guest writes (`/api/v1/public`) from a live business
       domain besides Kumpas's own. Every other route still trusts only Kumpas's origin (ADR-0009).
     - *Checks and emails.* A domain waiting for its records is checked every hour, a live one every
       day. The owner is emailed when it goes live, the owner and admins when it stops working. A
       domain that was switched off comes back by itself once its records are right.
     - *Screens.* A "Domain" tab on the Website page, as drawn on the wireframes canvas (approved
       2026-12-31).
     - *Certificates (replaces "the reverse proxy asks the API" above, for now).* The Kumpas team
       runs one command on the server per domain. It goes on only for a verified domain, gets the
       certificate with certbot, tests nginx's settings and reloads only if they pass, since that
       nginx serves other sites too. Rejected for now: automatic certificates, which change the
       shared server's setup, and an outside service such as Cloudflare, which adds a supplier and
       changes how the rate limits read visitors' addresses. Look again when running the command
       by hand becomes a burden.

9. **One featured trip (owner decision, 2026-12-31).** The owner and admins may feature one
   published trip; choosing another replaces it, and archiving the trip ends it. The database
   allows at most one per business and only a published one. A published website shows it large
   under the cover, on a dark shade of the site's colour, unless its Trips section is off; the
   booking page (either plan) lists it first with a "Featured" label. The public catalog stays in
   name order and marks the trip, so share pictures and the widget do not change.
   - *The website's home (owner decision, 2027-01-03; board "Business website home, built to be
     found"; being built on `feat/website-home`, tours only).* Replaces "large under the cover"
     above. The page opens with the headline, a plain sentence and a search by day and adults,
     beside the featured trip's video or photo with the "Featured trip" label. Without one that
     has a picture, the cover photo stands there unlabelled, then the trips' own photos; without
     any, the heading and search take the full width and the featured trip leads the list. Kumpas
     never picks a featured trip itself and claims nothing the business did not enter. The owner
     and admins write an introduction, since when they work, their group size, advice on which
     tour to choose with up to 5 trips to compare, and directions in words.

## Consequences

### Positive

- A business without a website gets one from the details it already keeps in Kumpas, with
  bookable trips that never go stale.
- One booking flow and one API still serve every channel.
- The first release needs no new dependency, no new domain and no hosting change.

### Negative / trade-offs

- One preset and no images make the first sites plain; images and more presets follow.
- Plans are set by the Kumpas team, not chosen by owners, until pricing is decided.
- Until domains arrive, the website's address is `/b/<slug>` on Kumpas's domain.
- Each own domain needs the Kumpas team to run a command on the server before it goes live.

### Risks

- Scope can grow into a general website builder; presets and fixed sections keep it bounded.
- Business content on public pages: escaping, link checks and the strict policy must hold.
- Phishing-style sites or false claims in quotes: covered by the terms of use and the ability
  to unpublish.
- Domains, later: certificate requests for unknown domains, abandoned domains taken over,
  and sign-in cookies on business domains; each is addressed in decision 8.

## Follow-up actions

- [x] SAD: note websites and plans in §3.2 (this ADR).
- [x] Plan setting on the organization, a Kumpas-team command to set it, and the pricing page.
- [x] Site data (draft and published), its API and the preset's content schema, with tests.
- [x] The preset drawn at `/b/<slug>`, and a preview of the draft.
- [x] The Website editor at `/o/<id>/website`.
- [x] Image uploads (ADR-0018): the logo, cover and about photo.
- [ ] A gallery section, if wanted.
- [x] Own domains as in decision 8 (approved 2026-12-31): the Domain tab, its API and table, guest
      pages by host, booking and payment return on the domain, the daily check, the server command
      and its guide. Built, with the security review and the trial on a domain of the product
      owner's done (2027-01-01). Not tried live yet: a deposit paid from a business's domain.

## References

- SAD §3.2 (MVP scope), §15, §16, §21 (SaaS pricing)
- ADR-0004 (public booking page), ADR-0005 (in-API sweeps), ADR-0006 (channels and widget),
  ADR-0009 (session safety and domains), ADR-0012 ("Public page" settings and roles)
- OPEN_DECISIONS.md: PD-007 (hosting), PD-008 (pricing)
