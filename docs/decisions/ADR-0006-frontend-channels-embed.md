# ADR-0006: Frontend channels: hosted pages and an iframe booking widget

- Status: Accepted
- Date: 2026-12-12
- Decision owner: Product owner (decisions of 2026-12-12)

## Context

SAD §21 recommends "hosted booking page first; widget as an additional channel". SAD §7.3 and
§8 describe the widget as a React + Vite static bundle that calls the public booking API, to be
built "after the hosted flow is stable; can be MVP if required by pilot".

The hosted flow is now built and verified (progress items 3 to 16). The product owner wants the
widget in the MVP:

- A business with its own website pastes a snippet on its Book button.
- A click opens the booking flow (calendar, times, guest details, deposit payment) over the
  business's own page. The guest is not sent to the Kumpas pages.
- A link shared on social media must also work, where no script can run.

Two facts shape the choice:

- **The API accepts only the web app's origin.** CORS is an allowlist (`allowedOrigins`), and
  `requireTrustedOrigin` refuses state-changing requests from any other origin (ADR-0009). A
  bundle calling the API from businesses' sites would need both opened to every site.
- **Payment runs on PayMongo's hosted checkout** (ADR-0005). Its page, and the hand-off to
  GCash and Maya, cannot be relied on inside an iframe. A redirect back proves nothing; only
  the verified webhook confirms payment (CLAUDE.md rule 7).

## Decision drivers

- One booking flow and one set of rules. The widget must not duplicate booking logic (SAD §7).
- Keep the API's same-origin boundary (ADR-0009) and its rate limits as they are.
- No new app, package or dependency for the pilot (CLAUDE.md rule 13).
- Works on phones, and in Facebook's and Instagram's in-app browsers for shared links.
- Pages that hold a session must never be framed (clickjacking).

## Options considered

### Option A: An iframe overlay served by the web app (selected)

A small loader script, `embed.js`, opens a modal over the business's page. The modal holds an
iframe of new `/embed/...` pages, which reuse the hosted booking screens in a minimal layout.

Benefits:
- The iframe's requests come from Kumpas's own origin: no CORS or origin-check change.
- One set of booking screens for both channels.
- Nothing new to install; `embed.js` is plain JavaScript with no library.

Trade-offs:
- `/embed/*` pages must allow framing by any site.
- An iframe is heavier than an inline bundle, and its height is fixed by the modal.

### Option B: React + Vite bundle calling the public API (SAD §8 wording)

Benefits:
- Renders inline in the business's page, styled to fit.

Trade-offs:
- Public CORS and a looser origin check for public booking routes.
- A second booking UI to build and keep in step with the hosted one.
- A new app in the monorepo, with its own build and hosting.

## Decision

1. **Channels.** Kumpas has three public channels, all on one booking flow and one API:
   - the hosted business page, `/b/<slug>`, and trip pages, `/b/<slug>/services/<id>`;
   - the same trip page as a link shared on social media;
   - the booking widget on a business's own website (Option A).
2. **The snippet** is a script tag for `embed.js` plus a normal link to the hosted trip page,
   marked `data-kumpas-book`. With the script, a click opens the widget. Without it (blocked
   script, no JavaScript), the link opens the hosted trip page. The dashboard shows the snippet
   per service, with "Copy link" beside it.
3. **The widget** is an overlay holding an iframe of `/embed/b/<slug>/services/<id>` and the
   pages after it (book, booking). The embed pages:
   - reuse the hosted page components, without links to the business page or "Find my booking";
   - *Added 2026-12-13 (owner decision):* show only what booking needs. The trip page leaves
     out the photos, description and package details, which the business's own site already
     shows, so the widget never shows other pictures or words than the site's. The trip's name
     and length, prices, fees, deposit and dates stay. The window's top bar names the business,
     sent by the page as a `title` message;
   - send the business page only non-sensitive messages: `kumpas:close`, `kumpas:booked`
     with the booking's status, and the business's public name as `title`. Never guest details
     or the booking link's token;
   - need no cookies or storage. The guest flow already keeps its state in the address.
4. **Framing.** Only `/embed/b/*` may be framed, by any site (owner decision, 2026-12-12: no
   per-business list of domains for the pilot). Every other page keeps
   `frame-ancestors 'none'` and `X-Frame-Options: DENY`. The rate limits, unpaid-hold share and
   cooldowns that protect the hosted page protect the widget too.
5. **Payment** opens in a new tab, from the guest's own click on "Pay deposit", so pop-up
   blockers allow it. The widget waits on the booking page, refreshing until the verified webhook
   confirms the payment. A booking made in the widget asks the API for an embed return address:
   PayMongo then sends the guest back to the embed booking page in that tab, which says the tab can
   be closed. The return address changes only the page the guest lands on, never the payment's
   state.
6. **Shared links** open the hosted trip page, with link-preview metadata (Open Graph) so a post
   shows the trip and the business. Payment there stays a full-page redirect, which works in
   in-app browsers. *Added 2026-12-13:* the preview shows a picture: the trip's first photo, or
   for the business's link its live website's cover, else its first trip's first photo. The API
   makes it as a 1200 × 630 JPEG (Facebook does not take WebP there) at
   `/api/v1/public/organizations/<slug>/share-image`. *Added 2027-01-01 (owner decision):* a link
   with no photo, as every link off the Website plan, shows a card the web app draws at
   `/b/<slug>/share-card`: the trip's or business's name, like a ticket. It leaves the price out:
   Facebook and others keep their own copy of a picture, so an old price could stay on a post.
7. **Website builders** (*added 2026-12-24, owner request that the widget work in WordPress, Google
   Sites, Wix and similar*). Builders change where and how the pasted code runs:
   - *Pasted code in a frame* (Wix): a window can't leave that frame. When `embed.js` finds itself
     in a frame, the Book link opens the hosted trip page in a new tab. The snippet's link carries
     `target="_blank"`, so it does the same if the builder removes the script.
   - *A frame's restrictions pass to the tabs it opens*, and browsers refuse a page with a
     `Cross-Origin-Opener-Policy` there. Guests' pages (`/b/*`, `/embed/b/*`) therefore send
     `unsafe-none`; without it, a guest who had paid came back to a browser error. These pages hold
     no session. Every other page keeps `same-origin`.
   - *Builders' own buttons*, which can't carry the `data-kumpas-book` mark (*owner decision,
     2026-12-25*): where the script is loaded, any link to a trip page on the script's own origin
     opens the widget. The site can't keep such a link as a plain one. Other links, also to the
     business's page, are left alone.
   - *Speed tools that merge or inline scripts*: when `embed.js` can't tell its own address, it uses
     the address of the marked link that was clicked, and leaves unmarked links alone. Otherwise it still opens only its own
     origin's trip pages.
   - *Themes that hide empty `div`s*: the widget's outer element sets its own display.
   - The `/embed/b/*` pages may also be placed in a site by address, without `embed.js`.

## Consequences

### Positive

- The widget needs no API boundary change and no second booking UI.
- Businesses without a website still get a link to share.

### Negative / trade-offs

- `/embed/*` can be framed by anyone, including sites that are not the business's.
- Payment leaves the business's page for PayMongo's tab; this cannot be avoided with a hosted
  checkout.
- Bookings from the widget and the hosted page both have source ONLINE; they are not told apart.

### Risks

- Browsers that limit iframe storage (Safari) would break a flow that relied on it. The embed
  pages must keep using none.
- A pop-up blocker could stop the payment tab if it were opened outside a click. It is opened
  only from the guest's click on a link.

## Follow-up actions

- [ ] Embed pages, framing headers, embed return address, `embed.js`, dashboard snippet, link
      previews (this slice).
- [ ] Try the widget on real WordPress, Wix, Google Sites and Squarespace sites once this version is
      in production.
- [ ] Revisit a per-business list of allowed domains if framing is abused.
- [ ] Revisit an inline (Option B) widget only if pilots need a widget styled into their page.

## References

- SAD §7.3, §8, §21, §22
- ADR-0005 (payments), ADR-0009 (same-origin API), ADR-0015 (open dates, date picker)
