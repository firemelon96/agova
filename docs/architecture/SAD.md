# AGOVA — Product Development Plan & Software Architecture Document

> **This Markdown file is the source of truth.** It was converted from `AGOVA_Product_Development_Plan_and_SAD_v1.0.docx` on 5 December 2026. Edit this file, not the `.docx`, which is kept only as the original v1.0 reference.
>
> **Revision 1.1 — 5 December 2026 (product-owner decisions):**
> - Status: approved as the architecture baseline. Items marked open, proposed or recommended stay unresolved until their decision or ADR is accepted.
> - API contract: shared Zod schemas (`packages/validation`) are the API contract. OpenAPI and Orval are deferred and not part of the MVP.
> - Roadmap: §18 now uses the canonical phases 0–8 from `docs/planning/IMPLEMENTATION_ROADMAP.md`.
> - AI-assisted workflow: Claude Code replaces Cursor (§19).

Version 1.1  |  5 December 2026 (v1.0: 29 November 2026)

> Document purpose: Establish the product direction, delivery plan, architecture baseline, engineering standards, and unresolved decisions for AGOVA before implementation begins.

### Working brand: AGOVA

Product category: Multi-tenant booking and scheduling SaaS

Initial launch geography: Palawan, Philippines

Growth ambition: Philippines-wide, with the architecture and brand capable of international expansion

Document status: Approved architecture baseline (v1.1). This does not mean all product decisions are final; see §21.

## Document control

| Field | Value |
|---|---|
| Document | AGOVA Product Development Plan & Software Architecture Document |
| Version | 1.1 — Approved baseline (1.0 initial planning baseline, 29 November 2026) |
| Date | 29 November 2026 |
| Status | Approved architecture baseline; open decisions in §21 remain unresolved |
| Audience | Founder/product owner, developers, designers, QA, technical collaborators |
| Primary implementation approach | AI-assisted development using Claude Code, with human review and controlled milestones |

### How to use this document

- Treat confirmed architectural direction as the starting baseline, not as permission to implement every listed feature immediately.
- Resolve the open product decisions before finalizing the MVP backlog.
- Keep decisions and changes in docs/decisions as Architecture Decision Records (ADRs).
- Use the implementation roadmap as phase gates. Do not ask an AI coding agent to build the entire system in one prompt.

> Important distinction: AGOVA is a business booking-management SaaS. It is not a consumer travel marketplace, a tour operator, or the PR Services project. Businesses use AGOVA to manage their own services and bookings.

## Contents

- 1. Executive summary
- 2. Product vision and positioning
- 3. Product scope and release strategy
- 4. Users and core workflows
- 5. Functional requirements
- 6. Non-functional requirements
- 7. Architecture overview
- 8. Technology stack
- 9. Monorepo and module boundaries
- 10. Domain and data architecture
- 11. Booking and availability design
- 12. Payment architecture
- 13. Multi-tenancy, identity, and authorization
- 14. API and integration standards
- 15. Infrastructure and deployment
- 16. Security, privacy, and reliability
- 17. Testing and quality strategy
- 18. Development roadmap and delivery gates
- 19. Claude Code / AI-assisted development workflow
- 20. Risks and mitigations
- 21. Open decisions
- 22. Initial ADR register
- Appendix A. Suggested repository structure
- Appendix B. MVP acceptance checklist

## 1. Executive summary

AGOVA is a multi-tenant SaaS platform that helps small and medium-sized service businesses publish bookable offerings, manage availability, accept reservations, collect payments where enabled, and administer customers and bookings from one workspace.

The first commercial learning environment is Palawan, where tourism and activity operators provide a practical starting segment. The product should not be hard-coded around Palawan or tourism. Its core booking engine should be designed to support multiple booking patterns—capacity-based experiences, inventory/date-range rentals, and appointment/time-slot services—while the MVP activates a deliberately narrow subset.

The recommended technical approach is a modular monolith in a pnpm/Turborepo monorepo. A Next.js application provides the business dashboard and hosted public booking pages. A React/Vite bundle provides an embeddable booking widget. An Express API owns business rules and data access. PostgreSQL is the source of truth, Prisma is the ORM, and Redis/BullMQ supports asynchronous work when background processing is introduced.

> Architecture principle: Start with one deployable backend and clear module boundaries. Do not split into microservices until independent scaling, team ownership, or operational evidence justifies the cost.

## 2. Product vision and positioning

### 2.1 Product vision

Make it easier for service businesses to accept and manage bookings without stitching together disconnected tools.

### 2.2 Positioning

AGOVA is a business booking and operations platform for service providers. It gives each business a branded way to present services and availability, accept reservations, manage customers, and coordinate payments.

### 2.3 Initial market strategy

- Launch and validate with a small number of Palawan-based businesses, especially operators with real booking and availability workflows.
- Use early onboarding to learn how businesses handle schedules, capacity, deposits, cancellations, walk-ins, and customer communication.
- Expand to other Philippine locations only after onboarding, support, pricing, and payment workflows are repeatable.
- Keep international expansion possible through configurable currency, timezone, locale, tax, and payment-provider abstractions. Do not build every international feature into the first release.

### 2.4 Product principles

- Business-first: the paying customer is the business; the end customer needs a frictionless booking experience.
- Simple onboarding: a small operator should be able to publish a bookable service without technical help.
- Reliable availability: never knowingly oversell capacity or double-book inventory.
- Provider independence: payment, email, and storage vendors must be replaceable behind adapters.
- Progressive capability: release a useful core before advanced automation, AI, or real-time features.
- Tenant isolation: one business must never access another business's private data.

## 3. Product scope and release strategy

### 3.1 Product model

AGOVA is a multi-tenant SaaS. Each business operates within an organization/workspace. Users may belong to one or more organizations and can hold different roles in each. Customers booking a service are not required to create an AGOVA user account for the initial guest-booking experience.

### 3.2 Recommended MVP scope

| Area | MVP recommendation | Notes |
|---|---|---|
| Organization workspace | Required | Create workspace, profile, timezone, basic settings, member invitations. |
| Service catalog | Required | Create and publish bookable services with descriptions, pricing, images, and booking rules. |
| Availability | Required | Start with one validated booking model; keep domain boundaries extensible for other models. |
| Public booking | Required | Hosted public booking page with guest checkout. |
| Booking management | Required | View, confirm, cancel, update status, add internal notes, find bookings. |
| Payments | Decision-gated | Integrate one provider first after merchant ownership and payment policy are confirmed. |
| Notifications | Required, basic | Booking confirmation and key status emails; queue delivery asynchronously. |
| Embedded widget | Recommended after hosted flow | Use the same API and booking domain; avoid separate booking logic. |
| Business website | Added (owner decision, 2026-12-12; ADR-0017) | Built from a preset by owners and admins, shown at `/b/<slug>`; trips stay live and booking is unchanged. One preset, no images in the first release; own domains after hosting (PD-007). |
| Analytics | Basic | Booking counts and status summaries; advanced reporting later. |
| SaaS subscriptions | Later | Do not confuse business subscription billing with customer booking payments. Two plans exist as a setting without billing: "Booking page and widget" and "Website" (ADR-0017). |
| AI features | Later | Only introduce after a concrete workflow and measurable value are defined. |

### 3.3 Booking model strategy

| Model | Typical use | Availability concept | Recommended treatment |
|---|---|---|---|
| Capacity-based | Tours, transfers, classes, group activities | A date/time departure with a maximum participant capacity | Candidate first model for Palawan tourism validation. Built for tours (ADR-0014, ADR-0015) and one-way transfers on scheduled trips (ADR-0020). |
| Inventory / date range | Equipment, vehicles, rooms, rentals | A finite number of units over a start/end date range | Accepted for rentals (ADR-0021): hidden numbered units held over a period, by the hour or the day; staff booking first, guests online next. Rooms booked by the night use the same units (ADR-0022, accepted, not built). |
| Appointment / time slot | Consultations, services, appointments | Duration-based slots constrained by working hours and staff/resource schedules | Design for later; requires slot generation and staff/resource rules. |

> Scope control: The platform may be architected for all three models, but the MVP should implement and validate one primary model first. Supporting all models at once increases edge cases, testing effort, and delivery risk.

### 3.4 Explicitly out of initial scope

- Consumer marketplace/discovery across unrelated businesses
- Commission collection or split payouts by AGOVA
- Complex accounting, payroll, or full ERP functionality
- Native iOS/Android applications
- Microservices, Kubernetes, Kafka, or event sourcing
- AI recommendations or AI customer support
- Multi-currency settlement and global tax automation

## 4. Users and core workflows

| Actor | Primary goals | Typical permissions |
|---|---|---|
| Business owner | Set up business, manage services, bookings, payments, staff | Organization owner/admin permissions |
| Staff member | Handle assigned operational tasks and customer bookings | Role- and permission-limited workspace access |
| Customer / guest | Find a service, view availability, book, pay if required, receive updates | Access only own booking through secure reference/token or authenticated account |
| AGOVA operator | Support tenants, manage platform configuration, monitor system health | Separate platform-operator access; not a normal tenant role |

### 4.1 Business onboarding workflow

1. Create account and verify contact method.
2. Create an organization/workspace and provide business details.
3. Set timezone, currency, contact details, and public profile.
4. Create a service and configure its booking rules.
5. Configure payment option when supported and approved.
6. Preview and publish hosted booking page or embed widget.
7. Test a booking and verify customer communication.

### 4.2 Customer booking workflow

The exact payment and confirmation sequence depends on the payment policy. A booking may be confirmed immediately, held pending payment, or require manual business approval. This must be finalized before implementing booking state transitions.

## 5. Functional requirements

| ID | Requirement |
|---|---|
| FR-ORG-01 | The system shall support multiple organizations/workspaces. |
| FR-ORG-02 | A user may belong to multiple organizations with an organization-specific role. |
| FR-ORG-03 | The system shall validate organization membership and permissions on the server for every protected operation. |
| FR-SVC-01 | A business shall be able to create, edit, archive, and publish bookable services. |
| FR-SVC-02 | A service shall support name, description, images, price, status, and booking rules appropriate to its booking model. |
| FR-AVL-01 | The system shall calculate availability from configured schedules, capacity/inventory, blocked periods, and existing reservations. |
| FR-AVL-02 | The system shall prevent overbooking through database-safe concurrency controls. |
| FR-BKG-01 | A customer shall be able to create a booking without being required to register for an AGOVA account. |
| FR-BKG-02 | Each booking shall have a unique, non-guessable public reference or access token. |
| FR-BKG-03 | The system shall track booking status and status history. |
| FR-BKG-04 | Authorized business users shall be able to create manual bookings. |
| FR-PAY-01 | Payment attempts and transactions shall be recorded independently from booking records. |
| FR-PAY-02 | Payment webhooks shall be signature-verified, idempotent, and replay-resistant. |
| FR-NOT-01 | The system shall send booking-related email notifications asynchronously. |
| FR-REP-01 | The dashboard shall show basic booking and revenue/payment summaries, with clear definitions. |

### 5.1 Booking statuses — proposed baseline

| Status | Meaning | Notes |
|---|---|---|
| PENDING | Booking created but not yet confirmed | May be awaiting payment or business approval. |
| CONFIRMED | Booking accepted and capacity/inventory allocated | Confirmation policy must be explicit. |
| CANCELLED | Booking cancelled | Retain record and cancellation reason. |
| COMPLETED | Service has been delivered | Useful for operational reporting. |
| NO_SHOW | Customer did not attend | Optional for first release. |
| EXPIRED | Temporary hold or payment window elapsed | Release capacity safely. |

> Do not conflate statuses: Booking status, payment status, and fulfillment status represent different concepts. A failed payment should not erase the booking or automatically imply cancellation unless the business policy says so.

## 6. Non-functional requirements

| Quality attribute | Initial target / requirement |
|---|---|
| Security | Tenant isolation, server-side authorization, secure sessions, input validation, rate limits, secure secrets. |
| Reliability | Database transactions for booking allocation; webhook idempotency; automated backups and restore tests. |
| Performance | Fast public service pages and availability queries under expected early-stage traffic; define measurable targets after baseline testing. |
| Scalability | Scale web/API/worker processes independently while retaining a modular monolith and shared PostgreSQL. |
| Maintainability | Strict TypeScript, module ownership, shared Zod API contracts, automated tests, ADRs, readable documentation. |
| Accessibility | Keyboard-accessible booking and dashboard flows; semantic HTML and appropriate contrast. |
| Portability | Dockerized deployment; provider adapters; environment-based configuration. |
| Observability | Structured logs, error tracking, health checks, and actionable operational alerts. |

Targets such as 99.9% uptime, exact response-time percentiles, retention periods, and recovery objectives should be set when the launch environment, budget, and operational expectations are known. Avoid claiming service levels before monitoring and support processes exist.

## 7. Architecture overview

### 7.1 Architectural style

Use a modular monolith with a separately runnable background worker. The API is the authoritative owner of business rules and data access. The Next.js app and widget are clients of the API; neither should duplicate booking or payment business logic.

### 7.2 Initial container view

### 7.3 Request and data flow

- Dashboard and hosted booking pages are delivered by Next.js.
- The embedded widget is an iframe of the web app's `/embed/*` pages, opened by a small loader script on the business's site, so it calls the same public booking API through the same origin (ADR-0006).
- The Express API validates requests, authenticates/authorizes users where applicable, applies domain rules, and persists data through Prisma.
- PostgreSQL is the source of truth for tenants, services, availability, bookings, and payment records.
- Redis/BullMQ is used for background jobs such as email delivery, webhook follow-up processing, and scheduled expiration tasks when those features are introduced.
- External providers are accessed through adapters; provider-specific payloads must not leak throughout core domain code.

## 8. Technology stack

| Layer | Selected technology | Adoption |
|---|---|---|
| Monorepo | Turborepo + pnpm | MVP |
| Language | TypeScript, strict mode | MVP |
| Business dashboard + hosted pages | Next.js App Router | MVP |
| Embeddable widget | Iframe of Next.js `/embed/*` pages, plain-JS loader (ADR-0006) | MVP (owner decision, 2026-12-12) |
| Backend API | Node.js + Express | MVP |
| API style / contract | REST; shared Zod schemas as the contract | MVP (OpenAPI deferred) |
| UI | Tailwind CSS + shadcn/ui | MVP |
| Client data fetching | TanStack Query | MVP where client-side server state is needed |
| Validation | Zod | MVP |
| Authentication | Better Auth | MVP, subject to deliberate Next.js/API session integration |
| Database | PostgreSQL | MVP |
| ORM / migrations | Prisma | MVP |
| Background jobs | BullMQ + Redis | Introduce when asynchronous jobs are needed |
| File/media | Cloudflare R2, uploads through the API (ADR-0018; replaces Cloudinary) | MVP: trip photos first |
| Email | Resend | MVP if email notifications are required |
| Payment gateways | Xendit or PayMongo adapter(s) | One provider first; select after capability and onboarding verification |
| API client generation | Orval | Deferred; reconsider only if OpenAPI is adopted later |
| Testing | Vitest, Supertest, Playwright | MVP |
| Error monitoring | Sentry | Before pilot/production |
| Load testing | k6 | Pre-scale / release validation |
| Deployment | Docker, Compose, Nginx, GitHub Actions | MVP deployment baseline |
| Hosting | Hostinger VPS | Recommended baseline, not yet user-confirmed |
| Edge / DNS | Cloudflare | Recommended if compatible with selected deployment setup |

### 8.1 Important implementation notes

- Better Auth with a separate Express API requires an explicit session-verification design. Decide whether the API verifies shared session cookies, uses signed tokens, or another supported integration. Configure trusted origins, cookie domain, SameSite, Secure, and CORS intentionally.
- Keep marketing pages inside apps/web initially unless there is a clear reason to deploy a separate marketing app.
- Do not introduce Redis solely because it is listed. Add it when BullMQ or a measured cache need exists.
- Do not use Redis as the authority for inventory or booking capacity. PostgreSQL transactions and constraints remain authoritative.
- Images are stored on Cloudflare R2 behind a small storage interface (R2 and in-memory, for tests), uploaded through the API, which checks and re-encodes each one (ADR-0018, owner decision 2026-12-13; this replaces Cloudinary as the initial choice).
- Use one payment provider first. Verify Philippine merchant onboarding, supported payment methods, webhook behavior, refunds, and settlement details before committing.
- Socket.IO, AI services, OpenTelemetry backends, Grafana, PgBouncer, and Kubernetes are not MVP requirements.

## 9. Monorepo and module boundaries

The repository should reflect deployable applications and meaningful domain boundaries. Avoid creating a package for every helper or small type.

### 9.1 Proposed repository structure

```text
agova/
├── apps/
│   ├── web/                 # Next.js dashboard + hosted public pages
│   ├── api/                 # Express REST API
│   ├── worker/              # BullMQ worker process (same domain code)
│   └── (no booking-widget app: the widget is the web app's /embed pages, ADR-0006)
├── packages/
│   ├── db/                  # Prisma schema, migrations, DB client
│   ├── auth/                # Better Auth configuration and shared auth helpers
│   ├── booking/             # Booking domain use cases and rules
│   ├── availability/        # Availability calculation and allocation rules
│   ├── payments/             # Payment contracts and provider adapters
│   ├── notifications/       # Notification templates and dispatch contracts
│   ├── validation/          # Shared Zod schemas
│   ├── api-client/          # Typed API client, if justified (Orval deferred)
│   ├── ui/                  # Shared presentational components, if justified
│   └── config/              # Shared lint, TS, and tooling configuration
├── infrastructure/
│   ├── docker/
│   ├── nginx/
│   └── deployment/
├── docs/
│   ├── product/
│   ├── architecture/
│   ├── database/
│   ├── api/
│   ├── security/
│   ├── operations/
│   └── decisions/
├── docker-compose.yml
├── pnpm-workspace.yaml
├── turbo.json
└── package.json
```

### 9.2 Dependency rules

- apps may depend on packages; domain packages must not import from apps.
- booking and availability modules must not depend on a specific payment provider.
- payments module exposes provider-neutral contracts and maps provider events into internal states.
- Prisma access should be centralized behind repositories or application services where it improves testability; avoid uncontrolled direct DB access from UI code.
- Keep shared UI components presentational; business-specific workflows belong in application/domain modules.
- Do not introduce circular package dependencies.

## 10. Domain and data architecture

### 10.1 Core entities — conceptual

| Entity | Purpose / key relationships |
|---|---|
| User | Identity record for a person who can sign in. |
| Organization | Tenant/workspace owned by a business. |
| Membership | User-to-organization relationship with role and status. |
| OrganizationSettings | Timezone, currency, public profile, booking defaults. |
| Service | Bookable offering owned by an organization. Its kind, tour, transfer or rental, is chosen when it is made and locked once it has bookings; a transfer has one route, from and to (ADR-0020); a rental has how many items, guests per item, hourly and daily prices, opening hours, a pick-up place and an optional "held at pick-up" line that Kumpas shows but does not track (ADR-0021). Accommodation, a room type with a nightly price and season prices, is being built: staff can set it up and book it, guests cannot yet (ADR-0022). |
| ServiceMedia | Images and media associated with a service. |
| AvailabilityRule | Recurring operating hours or schedule rules. |
| AvailabilityException | Blocked dates, special hours, closures. |
| Resource / Inventory | Optional staff, unit, or capacity resource depending on booking model. A rental's items are hidden numbered units (`rental_unit`), one per item, never shown to staff. Some can be out of use, such as for a repair: a `rental_outage` says how many, from when, until when (or until further notice) and a note only the team sees (ADR-0021 decisions 13–19). |
| Booking | Customer reservation, organization, service, dates/slot, quantity, status. A transfer booking also holds the guest's pick-up place (required) and drop-off place (optional), shown on the booking and never in emails (ADR-0020). A booking has either a departure or a rental period, never both and never neither; a rental booking holds specific units for its period (`rental_hold`, ADR-0021). |
| BookingGuest / Customer | Customer contact details associated with bookings. |
| BookingStatusHistory | Audit trail of status transitions. |
| Payment | Payment intent/transaction associated with a booking. |
| PaymentEvent | Provider webhook/event record for idempotent processing. |
| Refund | Refund records where supported by provider and policy. |
| Notification | Queued/sent/failed notification history. |
| AuditLog | Important security- and business-relevant actions. |

### 10.2 Tenant ownership

- Every tenant-owned business record must be linked to organizationId, directly or through a rigorously enforced parent relationship.
- The API must derive or validate organization access from the authenticated user's membership; never trust a client-supplied organizationId alone.
- Public booking endpoints must expose only published public data and explicitly permitted booking actions.
- Use compound indexes/unique constraints that include organizationId where uniqueness is tenant-scoped.
- Consider PostgreSQL row-level security only as an additional defense after the application-level tenant model is stable; it is not a substitute for authorization tests.

### 10.3 Data integrity

- Use foreign keys, unique constraints, check constraints where appropriate, and transactional writes.
- Use explicit decimal/numeric representations for money; never use floating-point arithmetic for monetary values.
- Store timestamps in UTC and retain the organization's IANA timezone for local scheduling and display.
- Record state transitions and important administrative overrides.
- Define retention, deletion, and export policies before production onboarding.

## 11. Booking and availability design

### 11.1 Shared booking lifecycle, model-specific allocation

The platform can share customer details, booking references, status history, notifications, cancellation policy evaluation, and payment association while using different allocation logic for capacity-based, inventory/date-range, and appointment/time-slot bookings.

### 11.2 Preventing double booking

- Perform availability validation and allocation within a database transaction.
- For capacity-based departures, atomically reserve quantity against the departure's remaining capacity; use row locks or conditional updates and verify affected row counts.
- For date-range inventory, model overlap and unit allocation explicitly. A simple availability read followed by an insert is unsafe under concurrency. Rentals (ADR-0021): in one transaction, lock the rental's service row, pick the lowest-numbered units with no overlapping hold and insert their holds; a PostgreSQL exclusion constraint (`btree_gist`, `unit_id WITH =, period WITH &&`, half-open ranges) refuses overlapping holds on a unit, so an item due back at 13:00 is free at 13:00. Cancelling or expiring a booking deletes its holds in the same transaction. Items out of use hold units in the same table under the same lock and constraint, each hold belonging to exactly one booking or outage, so everything that counts what is free counts them. Taking items out never cancels or changes a booking: if too few are free for the whole time it is refused, naming the bookings in the way. Accommodation (ADR-0022, being built) holds its nights in the same tables under the same lock and constraint, as whole local dates from arrival up to, not including, departure, and moves stays not yet started between a listing's units when that makes space; an entire house also sold by the room will hold every room in it.
- For appointments, enforce unique/overlap constraints appropriate to staff/resource and time interval, potentially using PostgreSQL range/exclusion constraints where suitable.
- Use temporary holds only with expiry and a reliable release process.
- Do not rely on Redis distributed locks as the only protection against overbooking.
- Test concurrent booking attempts against the same last available capacity.

### 11.3 Timezone rules

- Each organization has an IANA timezone, such as Asia/Manila.
- Business schedules are authored in the organization's local timezone.
- Persist actual booking instants in UTC, and preserve local date/time context where needed for recurring schedules.
- Define behavior for daylight-saving transitions before supporting regions that observe them.

### 11.4 Cancellation and rescheduling

Cancellation windows, fees, refund eligibility, rescheduling limits, and manual overrides are business policies. Model them as explicit configuration and record the policy result at the time of the booking so future policy changes do not rewrite historical decisions.

## 12. Payment architecture

### 12.1 Ownership recommendation

Recommended initial model: each business connects and operates its own payment gateway account, subject to the selected provider's supported platform/merchant model and onboarding requirements. AGOVA should not collect all customer funds into a platform account and redistribute them unless a separately reviewed marketplace/payfac model is intentionally adopted.

### 12.2 Separate payment and booking states

| Payment state | Meaning |
|---|---|
| UNPAID | No successful payment recorded. |
| PENDING | Payment initiated; waiting for provider result. |
| SUCCEEDED | Provider-confirmed successful payment. |
| FAILED | Provider-confirmed failure or terminal error. |
| CANCELLED | Payment attempt cancelled. |
| EXPIRED | Payment window elapsed. |
| PARTIALLY_REFUNDED | Some amount refunded, if supported. |
| REFUNDED | Full refund completed, if supported. |

### 12.3 Provider adapter responsibilities

- Create payment intent/checkout session using provider-specific API.
- Normalize provider response into internal payment records without losing provider reference IDs.
- Verify webhook signatures using provider-prescribed methods.
- Persist webhook event IDs and enforce idempotent processing.
- Handle duplicate, delayed, out-of-order, and replayed webhook events.
- Reconcile payment status with provider APIs where necessary.
- Represent provider capabilities explicitly; do not assume all gateways support the same methods, refunds, recurring billing, or settlement features.

### 12.4 Payment flow — proposed

1. Create booking in an appropriate pending/held state according to the chosen payment policy.
2. Create a payment record and initiate checkout through the organization's configured provider.
3. Return the checkout action to the customer without treating a browser redirect as proof of payment.
4. Receive the provider webhook and verify its signature.
5. Store the event idempotently, then update the payment record and booking state according to policy.
6. Send confirmation notification after the authoritative state transition.
7. Run reconciliation and expiration processes for unresolved attempts.

> Decision required: Choose online full payment, deposit, pay-later/offline, or a configurable combination. Also decide whether a booking is confirmed before payment, held pending payment, or manually approved. This affects capacity allocation, expiration, refunds, and customer messaging.

## 13. Multi-tenancy, identity, and authorization

### 13.1 Tenant model

Use shared database/shared schema tenancy with organizationId scoping for the initial product. This is operationally economical and suitable for early SMB SaaS, provided tenant scoping is consistently enforced and tested.

### 13.2 Roles

| Role | Proposed access |
|---|---|
| OWNER | Full organization control, billing/settings, members, services, bookings. |
| ADMIN | Operational and configuration access, excluding owner-only sensitive actions if desired. |
| STAFF | Limited operational access based on permissions/assignments. |
| VIEWER | Read-only access, optional for a later release. |

Role names and permission granularity should be finalized with real pilot workflows. Avoid assuming every business needs a complex role matrix at launch.

### 13.3 Authentication integration

Better Auth is the selected candidate. Because the dashboard and API are separate applications, create a documented authentication boundary. The API must independently validate the session or credential on every protected request. Define cookie domain, secure flags, same-site behavior, allowed origins, CSRF posture, and local development origins. Add integration tests for organization switching and cross-tenant denial.

### 13.4 Guest booking access

Guest customers should receive a secure booking reference/access mechanism. Avoid sequential IDs or easily enumerable booking URLs. Limit what a guest can view or change, and require verification for sensitive actions such as cancellation or changing customer details.

## 14. API and integration standards

- Use versioned REST routes, for example /api/v1/... .
- Define request and response contracts as shared Zod schemas in packages/validation; the API and its clients import the same schemas. OpenAPI is deferred.
- Validate request bodies, query parameters, and path parameters with Zod.
- Use consistent error envelopes with stable machine-readable error codes.
- Apply pagination, filtering, and sorting conventions to list endpoints.
- Use idempotency keys for operations where retries could create duplicate bookings or payment attempts.
- Keep provider-specific webhook routes isolated and verify signatures before processing.
- Derive client types from the shared Zod schemas. Generated clients (Orval) are deferred unless a later ADR adopts OpenAPI.

### 14.1 Suggested API areas

| Area | Example route group |
|---|---|
| Auth / session | /api/v1/auth/* |
| Organizations | /api/v1/organizations/* |
| Members | /api/v1/organizations/:orgId/members/* |
| Services | /api/v1/organizations/:orgId/services/* (a rental's items out of use: `:serviceId/outages`, for staff too) |
| Public catalog | /api/v1/public/:slug/services/* |
| Availability | /api/v1/public/:slug/availability/* |
| Bookings | /api/v1/bookings/* and /api/v1/public/:slug/bookings |
| Payments | /api/v1/payments/* |
| Webhooks | /api/v1/webhooks/:provider |
| Reports | /api/v1/organizations/:orgId/reports/* (built: `reports/overview`, ADR-0016) |
| Website | /api/v1/organizations/:orgId/website (read; `draft`, `publish`, `unpublish`) and /api/v1/public/organizations/:slug/website (built, ADR-0017) |
| Access requests | /api/v1/access-requests (built: `POST` only, no session; emails the Kumpas team and stores nothing; rate limited) |

## 15. Infrastructure and deployment

Recommended cost-conscious starting point: Docker Compose on a VPS, fronted by Nginx and optionally Cloudflare. This is a recommendation based on the project's cost-conscious approach, not a hosting decision confirmed by the product owner.

- Deploy web, API, and worker as separate containers/processes from the same monorepo.
- Run PostgreSQL and Redis on a private Docker network; do not expose database/cache ports publicly.
- Use persistent volumes, automated off-server backups, and periodic restore tests.
- Terminate TLS at the reverse proxy; redirect HTTP to HTTPS.
- Use environment-specific secrets; never commit .env files or provider credentials.
- Set health/readiness endpoints and container restart policies.
- Use GitHub Actions for lint, typecheck, tests, build, and controlled deployment.
- Use a staging environment before production changes.

A managed database or managed hosting may become preferable as reliability requirements grow. Revisit the VPS choice when support burden, backup requirements, or uptime needs exceed the savings.

## 16. Security, privacy, and reliability

| Control | Baseline requirement |
|---|---|
| Authentication | Secure sessions, account verification, password/session policies, MFA evaluation for owners/operators. |
| Authorization | Server-side role and organization membership checks on every protected action. |
| Tenant isolation | Automated cross-tenant access tests; organization scoping in all data access paths. |
| Input security | Zod validation, output encoding, safe file upload rules, parameterized DB access via ORM. |
| Web security | HTTPS, secure cookies, appropriate CORS, CSRF protection where cookie auth applies, Helmet, rate limiting. |
| Payment security | Never store raw card data; use provider-hosted/tokenized payment flows; verify webhooks. |
| Secrets | Secret manager or protected deployment environment; rotation procedure; no secrets in Git or logs. |
| Auditability | Record sensitive actions, payment state changes, role changes, and administrative overrides. |
| Backups | Automated backups, off-server copy, encryption where available, restore drills. |
| Privacy | Collect only necessary customer data; define access, retention, export, and deletion handling. |

The product should be reviewed against applicable Philippine privacy and consumer requirements before public launch. This document is an engineering baseline, not legal advice or a compliance certification.

## 17. Testing and quality strategy

| Test level | Tool | What must be covered |
|---|---|---|
| Unit | Vitest | Pricing rules, availability calculations, state transitions, validation, provider mapping. |
| API integration | Vitest + Supertest | Auth, tenant scoping, service CRUD, booking creation, payment webhook processing. |
| Database integration | Test PostgreSQL environment | Transactions, constraints, concurrency, migrations, rollback behavior. |
| End-to-end | Playwright | Business onboarding, service publish, customer booking, payment outcome, cancellation. |
| Load / concurrency | k6 | Public availability and simultaneous attempts for scarce capacity. |
| Security checks | Automated dependency/static checks + manual review | Authorization boundaries, injection, secrets, rate limits, webhook verification. |

### 17.1 Release quality gates

- Lint and formatting checks pass.
- TypeScript strict checks pass.
- Unit and integration tests pass.
- Critical E2E booking paths pass in staging.
- Tenant isolation tests pass.
- Payment webhook tests include duplicate and invalid signatures.
- Database backup and restore procedure is verified.
- No unresolved critical/high security issues are accepted without explicit risk approval.

## 18. Development roadmap and delivery gates

The canonical phase list is `docs/planning/IMPLEMENTATION_ROADMAP.md`; keep this table matching it.

| Phase | Focus | Exit criteria |
|---|---|---|
| 0. Product validation | Confirm first customer segment, booking model, confirmation and payment policy, pricing assumptions, hosting, pilot criteria. | Signed-off product brief and MVP boundary. |
| 1. Repository foundation | Monorepo, CI, lint, typecheck, env validation, DB, logging, app and deployment skeleton. | Clean build and documented local setup. |
| 2. Identity and tenancy | Better Auth integration with an explicit API session-verification design; organizations, memberships, roles. | Auth/API session contract tested; cross-tenant access tests pass. |
| 3. Service catalog | Business profile, services, publish flow. | A business can publish a valid service securely. |
| 4. Booking core | Selected booking model, availability, transactional allocation, guest booking. | Concurrent booking tests prove no overselling for the chosen model. |
| 5. Payments and notifications | One gateway if required, verified webhooks, payment states, email. | Sandbox payment and notification flow tested, including failure paths. |
| 6. Public experience | Hosted booking page, responsive flow, widget if validated. | Pilot customer can complete a booking on mobile and desktop. |
| 7. Pilot readiness | Support procedures, monitoring, backup/restore, data/privacy review, pricing test. | A small controlled pilot can be supported operationally. |
| 8. Expansion | Additional booking models, second gateway, advanced reports, subscriptions. | Prioritize only from validated demand and operational evidence. |

> Suggested sequencing: Do not build the entire generalized booking engine before testing with a real business. Build a clean domain boundary, implement one booking model well, and expand using evidence from pilot workflows.

## 19. Claude Code / AI-assisted development workflow

### 19.1 Preparation before coding

1. Create and maintain docs/product/PRODUCT_BRIEF.md.
2. Create docs/architecture/SAD.md from this baseline and update it as decisions are made.
3. Create docs/architecture/DOMAIN_MODEL.md and docs/database/ERD.md before schema implementation.
4. Create docs/decisions/ADR-0001 through ADR-0005 for the key architecture choices.
5. Define coding standards, package boundaries, API conventions, and test expectations in repository instructions.
6. Create a feature backlog with acceptance criteria and dependencies.

### 19.2 Recommended AI task cycle

1. Ask the agent to inspect the relevant docs and existing code before proposing changes.
2. Request a short implementation plan, impacted files, risks, and tests before code edits.
3. Implement one vertical slice or bounded task at a time.
4. Require tests and typechecks with every meaningful change.
5. Review diffs manually; do not accept broad refactors unrelated to the task.
6. Update docs and ADRs when architecture or behavior changes.
7. Commit small, coherent changes using descriptive Conventional Commit messages.

### 19.3 Suggested repository agent rules

- Do not invent product requirements. Ask or mark assumptions when requirements are missing.
- Follow the approved SAD, product brief, and ADRs; identify conflicts instead of silently overriding them.
- Keep business rules in the API/domain layer, not in the widget or dashboard.
- Enforce organization membership and tenant scoping on the server.
- Use database transactions for booking allocation and idempotency for retryable operations.
- Never treat a payment redirect as authoritative payment confirmation; use verified provider events.
- Write tests for success, failure, authorization denial, and concurrency-sensitive cases.
- Do not add dependencies or infrastructure without explaining why they are needed.

## 20. Risks and mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| MVP scope too broad | Delayed launch, many edge cases | Choose one initial booking model and defer other models. |
| Double booking | Lost revenue and customer trust | Transactional allocation, constraints/locking, concurrency tests. |
| Tenant data leakage | Severe privacy/security incident | Centralized authz helpers, org scoping, negative tests, audit. |
| Payment provider mismatch | Blocked onboarding or incomplete flows | Verify merchant model, methods, webhooks, refunds before implementation. |
| Payment and booking state confusion | Incorrect confirmations/refunds | Separate state machines and explicit policy transitions. |
| VPS operational burden | Downtime or data loss | Automated backups, restore drills, monitoring, documented runbooks. |
| AI-generated architecture drift | Inconsistent codebase | Agent rules, ADRs, small tasks, human code review. |
| Low willingness to pay | Weak SaaS economics | Pilot with real businesses; validate pricing and operational savings early. |

## 21. Product-owner decisions

| Decision | Current recommendation | Status |
|---|---|---|
| First MVP customer segment | Small and mid-sized Palawan tour and activity operators, plus one business offering tours, transfers, rentals and accommodation. | Decided 2026-12-06, amended 2026-12-25 (PD-001). |
| First booking model | Capacity-based departures, priced per person; transfers (ADR-0020) and rentals (ADR-0021) added since. | Decided 2026-12-06 (PD-002, ADR-0004). |
| Payment policy | A deposit set per service, paid online; the balance on the day; staff record offline payments. | Decided 2026-12-06 (PD-004). |
| Payment account ownership | Each business connects its own PayMongo account. | Decided 2026-12-07 (PD-006, ADR-0005); PayMongo's answer on platform use is still awaited. |
| Initial gateway | PayMongo. | Decided 2026-12-07 (PD-005, ADR-0005). |
| Booking confirmation | At once without a deposit; held 15 minutes while a deposit is paid; "on request" services wait for the business. | Decided 2026-12-06 (PD-003, ADR-0004). |
| Customer booking channel | Hosted booking pages and an iframe widget. | Decided 2026-12-12 (PD-009, ADR-0006). |
| Hosting | Docker Compose on one Hostinger VPS, at getkumpas.com. | Decided 2026-12-13 (PD-007, ADR-0008). |
| SaaS pricing | Test pricing with pilot businesses; do not hard-code tiers prematurely. | Open (PD-008). |
| Organization roles | Owner, admin and staff, with one transferable owner. | Decided 2026-12-06 (PD-010, ADR-0012). |
| Pilot success criteria | Choose targets from the product brief's success measures. | Open (PD-011). |

[OPEN_DECISIONS.md](OPEN_DECISIONS.md) holds the details and is the list to keep current. A decision still open needs acceptance criteria, and an ADR where it is architectural, before its implementation phase.

## 22. Initial Architecture Decision Record (ADR) register

| ADR | Decision topic | Outcome |
|---|---|---|
| ADR-0001 | Application architecture | Modular monolith first; no microservices for MVP. |
| ADR-0002 | Multi-tenancy | Shared PostgreSQL database/schema with organization-scoped records. |
| ADR-0003 | Backend contract | Express REST API with shared Zod schemas as the API contract; OpenAPI deferred. |
| ADR-0004 | Booking architecture | Shared lifecycle with model-specific availability/allocation strategies. |
| ADR-0005 | Payments | PayMongo first, behind a provider adapter, on each business's own account. |
| ADR-0006 | Frontend channels | Next.js hosted pages plus an iframe widget served by the web app. |
| ADR-0007 | Authentication | Better Auth with explicit API session verification boundary. |
| ADR-0008 | Deployment | Docker Compose on one VPS behind its nginx. |
| ADR-0009 | Session verification | A same-origin proxy from the web app to the API. |
| ADR-0010 | Account lifecycle | Verification, password reset and invitations over email. |
| ADR-0011 | OAuth sign-in | Google, for invited users only. |
| ADR-0012 | Organization roles | Owner, admin and staff; one owner. |
| ADR-0013 | Product name | Kumpas; AGOVA stays the internal codename. |
| ADR-0014 | Tour services | Day and package tours, joiner and private. |
| ADR-0015 | Tour availability | Open by default, with closed dates. |
| ADR-0016 | Dashboard reporting | Basic reports; revenue for owners and admins. |
| ADR-0017 | Business websites | From a preset, with plans and domains. |
| ADR-0018 | Images | Cloudflare R2, uploaded through the API. |
| ADR-0020 | Transfers | One-way rides on scheduled trips. |
| ADR-0021 | Rentals | Numbered units held over a period. |

The [decision index](../decisions/README.md) holds each ADR's status.

## Appendix A. Suggested initial documentation set

| File | Purpose |
|---|---|
| docs/product/PRODUCT_BRIEF.md | Problem, users, value proposition, MVP scope, success metrics. |
| docs/product/REQUIREMENTS.md | Functional and non-functional requirements with IDs and acceptance criteria. |
| docs/architecture/SAD.md | Approved system architecture and constraints. |
| docs/architecture/DOMAIN_MODEL.md | Domain concepts, state transitions, and invariants. |
| docs/database/ERD.md | Entity relationship diagram and schema notes. |
| packages/validation | API contract as shared Zod schemas (OpenAPI deferred). |
| docs/security/SECURITY.md | Threat model, authz rules, secrets, webhook controls. |
| docs/operations/RUNBOOK.md | Deployment, backup, restore, monitoring, incident steps. |
| docs/decisions/ADR-*.md | Decision records with context, options, decision, consequences. |

## Appendix B. MVP acceptance checklist

- ☐ A business can create a workspace and securely invite a staff member.
- ☐ A business can create and publish a service with correct booking rules.
- ☐ A customer can view public service details and valid availability.
- ☐ A customer can create a booking without creating an AGOVA account.
- ☐ Simultaneous attempts for the final available capacity cannot oversell.
- ☐ A business user can view and manage bookings according to role permissions.
- ☐ Payment state is tracked independently from booking state.
- ☐ Webhook signature verification and idempotency are tested in sandbox.
- ☐ Customer and business notifications are sent or visibly retried after failure.
- ☐ Cross-tenant access attempts are denied and covered by automated tests.
- ☐ Backups are automated and a restore has been successfully rehearsed.
- ☐ Monitoring, support contact, and basic incident procedures exist before public launch.

## Closing note

AGOVA should earn complexity through validated customer needs. The immediate goal is not to build the broadest booking platform possible; it is to build a dependable booking workflow for a real Palawan business, learn from actual operations, and expand the product without compromising its core architecture.
