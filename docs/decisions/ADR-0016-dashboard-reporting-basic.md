# ADR-0016: Basic dashboard reporting, with revenue for owners and admins

- Status: Accepted
- Date: 2026-12-12
- Decision owner: Product owner (decisions of 2026-12-12)

## Context

FR-REP-01 asks for "basic booking and revenue/payment summaries, with clear definitions" (SAD §5). SAD §3
rates analytics as "Basic: booking counts and status summaries; advanced reporting later", and SAD
§14 reserves `/api/v1/organizations/:orgId/reports/*` without defining it. Today the Overview
page has no figures.

A dashboard brief (2026-12-12) asked for a richer Overview: summary cards, revenue and booking
charts over time with Daily/Weekly/Monthly grouping, comparisons with the previous period, a
status breakdown and popular services. It also asked for toasts. The proposal was drawn on the
wireframes canvas, and four questions went to the product owner:

1. What "revenue" means.
2. Whether trends and period comparisons go beyond "basic" now.
3. Whether to add the libraries the shadcn components need: recharts (Chart) and sonner (toasts).
4. Who sees revenue.

## Decision drivers

- One clear, written definition for each figure (FR-REP-01).
- Keep within the approved "basic" scope until demand shows otherwise (SAD §3, roadmap stage 8 in §18).
- Business rules and tenant scoping stay in the API (CLAUDE.md rules 3 and 4).
- Booking state and payment state stay separate (rule 6).
- Few new dependencies, each one explained (rule 13).

## Options considered

### Revenue definition

- **A: Payments received, less refunds, by when the money changed hands (selected).** Matches
  money the business actually has. It comes straight from `payment` rows and needs no estimate.
- **B: Booked value (booking totals).** It counts money not yet paid, and mixes booking state
  with payment state.

### Reporting scope

- **A: Basic now (selected).** Counts, status summaries, revenue received, popular services,
  upcoming departures, recent bookings.
- **B: Trends now.** Time-series charts and period comparisons. Not approved yet.

### Charts and toasts

- **recharts:** approved. Basic reporting needs no chart: labelled bars in plain markup cover the
  status breakdown and popular services. recharts is added only when a chart needs it.
- **sonner:** approved for toasts, through the shadcn Sonner component.
- **vaul (Drawer):** not needed. The multi-step New booking flow uses the existing Dialog.

## Decision

1. **Revenue received** for a period means the sum of `payment` rows that:
   - have kind PAYMENT and status SUCCEEDED,
   - are not voided,
   - and have `receivedAt` inside the period.

   SUCCEEDED, not-voided REFUND rows in the same period are subtracted. Amounts are in the
   organization's currency, as minor units. Bookings in any state count: a payment kept on a
   cancelled booking is still money received.
2. **Reporting stays basic.** The Overview shows:
   - bookings made in the period, and how they stand now by status;
   - pending work, as two counts: requests waiting for an answer, and deposits not yet paid;
   - upcoming departures with their guests;
   - popular services, by bookings made, with cancelled bookings left out;
   - recent bookings;
   - revenue received (decision 1).

   No time-series charts and no comparisons with a previous period, until the product owner
   approves them.
3. **Revenue only for owners and admins.** A new organization action, `revenue:view`, is given to
   ADMIN and OWNER (ADR-0012). The API leaves out revenue figures for anyone without it, rather
   than the web app hiding them. Staff still see each booking's price and payments, as today.
4. **Reports are computed by the API** on request, from PostgreSQL, scoped to the organization,
   under `/api/v1/organizations/:orgId/reports/*` (SAD §14). Figures are not stored or cached for
   the pilot. Periods and day boundaries use the organization's IANA timezone.
5. **Dependencies:** sonner is added with the shadcn Sonner component when toasts are built.
   recharts is approved but not added until a chart needs it.

## Consequences

### Positive

- Every figure has one written definition, which can be shown beside it.
- No new tables, jobs or caches.
- Revenue stays visible to the people who manage money, enforced on the server.

### Negative / trade-offs

- No trends yet. Owners who want to see change over time must compare figures themselves.
- Computing on each request costs a few aggregate queries per Overview load. At pilot volumes this
  is small. It is revisited if it becomes slow.

### Risks

- A `payment` row does not record PayMongo's test or live mode. Production refuses test keys and
  test webhooks (`liveKeysOnly`), so no test payment is recorded there. In development and staging,
  test payments count as revenue.
- Staff can still add up revenue from individual bookings. Decision 3 hides the total, not the
  payments.

## Follow-up actions

- [x] Plan and build the reports API (`reports:summary` and the Overview's lists). Done: `reports/overview`.
- [x] Add `revenue:view` to the role table and its tests. Done.
- [x] Build the Overview on the reports API, with loading, empty and error states. Done.
- [x] Add sonner and the toast conventions shown on the wireframes canvas (2026-12-12: `lib/notify.ts`, Toaster in the app shell).
- [x] Update SAD §14 with the reports endpoints once they exist. Done.

## References

- SAD §3 (analytics), §5 (FR-REP-01), §14 (API surface), §18 (roadmap)
- ADR-0004 (one currency per organization), ADR-0005 (payments), ADR-0012 (roles)
- Wireframes canvas, page "Overview and calendar (proposal)"
