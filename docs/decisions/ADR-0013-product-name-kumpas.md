# ADR-0013: Product name: Kumpas (formerly AGOVA)

- Status: Accepted
- Date: 2026-12-09
- Decision owner: Product owner

## Context

The product was called AGOVA. Before the pilot, two problems came up:

- **AGOVA reads like Agoda.** Agoda is one of the best-known travel booking brands in Southeast
  Asia, including the Philippines. The names differ by one letter, sound alike, and both deal in
  travel bookings. Guests receiving "Booking confirmed" from AGOVA, or paying a deposit on an
  AGOVA page, could take it for an Agoda phishing attempt; email filters could too. It also
  invites search confusion and a trademark dispute after the brand has grown.
- **agova.com is on auction** (bidding from USD 199), so the name also had no domain ready.

Renaming costs least now: no customers, no published links, no printed material, and no domain
bought.

## Decision drivers

- Clearly different from Agoda, Klook, Traveloka, Booking.com and Trip.com.
- Easy to say in English and Filipino; not tied to tours, since other service businesses may
  follow.
- Domains available at normal prices, and no sign of another business using the name.

## Options considered

About 75 names were checked (2026-12-09): real Filipino and English words, and invented ones.
Every real-word .com was taken. The owner shortlisted **Daloy** ("flow") and **Kumpas** (a
conductor's beat; tempo).

- **Daloy:** familiar and pleasant, but daloy.ph, daloy.app, daloy.co, daloyapp.com and
  daloyph.com were all registered by others, a sign the name is wanted elsewhere.
- **Kumpas (selected):** kumpas.ph and kumpas.com.ph appeared free (DNS check; .ph has no
  public WHOIS), as did getkumpas.com, kumpasapp.com and kumpashq.com. kumpas.com is listed on a
  domain marketplace. No company, app or software called Kumpas was found.

## Decision

1. The product is **Kumpas**. The tagline "Business in Motion." stays, as does the design system
   (the wordmark keeps its style: "Kumpas" in Space Grotesk with the cyan dot).
2. **Everything users see says Kumpas:** pages, page titles, the wordmark, emails (subjects,
   bodies and the shared layout), API messages, the legal drafts, and the default sender name.
3. **AGOVA stays as the internal codename:** the `@agova/...` packages, the repository, the
   database, Docker names, folders, code comments, the `agova_last_org` cookie and existing
   migrations. Renaming them would be large and risky for no user benefit.
4. **Key-derivation labels never change:** `agova:payment-keys:v1` encrypts stored PayMongo
   keys and `agova:booking-link:v1` signs guest booking links. Changing either would make the
   stored keys unreadable and break every booking link.
5. **Business names and contact addresses may not look like Kumpas or AGOVA** (ADR-0012's name
   rule, extended): look-alike letters for k, u, m, p and s were added, "rn" reads as "m", and
   AGOVA stays refused while older emails carry it. "kumpas" is a reserved public address.
6. **Domain:** the pilot runs on a dedicated subdomain of palawanwebsolutions.com, which the
   owner owns and already sends email from (likely `app.palawanwebsolutions.com`; set during
   deployment, PD-007). Kumpas's own domain (kumpas.ph or similar) comes later; when the app
   moves, the old addresses keep redirecting, since booking links in emails carry the host.
   **Moved 2026-12-18 (owner):** Kumpas runs on `getkumpas.com` (kumpas.com is a premium domain at about US$20,000). `www.getkumpas.com` and `kumpas.palawanwebsolutions.com` redirect to it (301); the old subdomain keeps its own certificate for the redirect. Email sends from `mail.getkumpas.com` (ADR-0010).
7. ADRs written before this date keep the name AGOVA; they are records and are not rewritten.

## Consequences

### Positive

- No resemblance to Agoda for guests, email filters or trademark examiners.
- The pilot needs no domain purchase; palawanwebsolutions.com is owned, on Cloudflare, and
  verified in Resend.

### Negative / trade-offs

- Two names in the codebase: Kumpas for users, AGOVA inside. CLAUDE.md and the README say so.
- Fewer people know the word "kumpas"; marketing copy may need a line explaining it.
- Businesses whose real name contains "kumpas" cannot rename themselves to it; the operator can
  still create them with that name.
- Moving from the palawanwebsolutions.com subdomain to Kumpas's own domain later means
  re-registering PayMongo webhooks, updating Google sign-in redirects and keeping redirects.

### Risks

- **Cookie safety on a shared domain** (ADR-0009, L2 review): a site on a sibling subdomain can
  plant a cookie the app receives. The owner controls every subdomain; the WordPress test site
  on one must be deleted or moved before go-live (ADR-0009 production checklist).
- Domain availability was a snapshot, and the web searches were not a trademark search.

## Follow-up actions

- [x] Rename what users see; extend the look-alike rule; reserve "kumpas" (2026-12-09).
- [ ] Owner: register kumpas.ph and kumpas.com.ph (confirm with a registrar), and getkumpas.com
      or kumpasapp.com; optionally ask the price of kumpas.com.
- [ ] Owner: IPOPHL trademark search for KUMPAS (software, business management, travel booking
      services); SEC/DTI business-name check; Facebook and Instagram usernames.
- [ ] Owner: change the sender name in the local and production `EMAIL_FROM` to "Kumpas".
- [ ] Owner: delete or move the WordPress test site before go-live.
- [ ] Later, optional: rename the internal packages and repository.

## References

- ADR-0009 (production checklist: sibling subdomains), ADR-0010 (email sender domain),
  ADR-0012 (business-name rule)
