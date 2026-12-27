# Architecture Decision Records

Store one decision per file using `ADR-0001-short-title.md`.

Statuses:
- Proposed — recommendation awaiting owner approval.
- Accepted — approved and current.
- Rejected — considered and declined.
- Superseded — replaced by a later ADR.

Do not mark an ADR Accepted unless the product owner has approved it.

## Index

| ADR | Title | Status | Date |
|---|---|---|---|
| [ADR-0001](ADR-0001-modular-monolith.md) | Modular monolith application architecture | Accepted | 2026-12-05 |
| [ADR-0002](ADR-0002-multi-tenancy-shared-schema.md) | Multi-tenancy with a shared PostgreSQL schema and organization-scoped records | Accepted | 2026-12-05 |
| [ADR-0003](ADR-0003-rest-api-zod-contract.md) | Express REST API with shared Zod schemas as the API contract | Accepted | 2026-12-05 |
| [ADR-0004](ADR-0004-booking-architecture-capacity-first.md) | Booking architecture and the first booking model (capacity-based departures) | Accepted | 2026-12-06 |
| [ADR-0005](ADR-0005-payments-paymongo-business-accounts.md) | Online payments through each business's own PayMongo account | Accepted | 2026-12-07 |
| [ADR-0006](ADR-0006-frontend-channels-embed.md) | Frontend channels: hosted pages and an iframe booking widget | Accepted | 2026-12-12 |
| [ADR-0007](ADR-0007-better-auth-api-session-boundary.md) | Better Auth with an explicit API session-verification boundary | Accepted | 2026-12-05 |
| [ADR-0008](ADR-0008-deployment-single-vps.md) | Pilot deployment on one VPS behind the existing nginx | Accepted | 2026-12-13 |
| [ADR-0009](ADR-0009-session-verification-same-origin-proxy.md) | Session verification through a same-origin proxy to the API | Accepted | 2026-12-06 |
| [ADR-0010](ADR-0010-account-lifecycle-email.md) | Account lifecycle over email: verification, password reset, and invitations | Accepted | 2026-12-06 |
| [ADR-0011](ADR-0011-oauth-sign-in.md) | OAuth sign-in with Google, for invited users only | Accepted | 2026-12-06 |
| [ADR-0012](ADR-0012-organization-roles.md) | Organization roles and membership rules for the pilot | Accepted | 2026-12-06 |
| [ADR-0013](ADR-0013-product-name-kumpas.md) | Product name: Kumpas (formerly AGOVA) | Accepted | 2026-12-09 |
| [ADR-0014](ADR-0014-tour-services.md) | Tour services: day and package tours, joiner and private | Accepted | 2026-12-11 |
| [ADR-0015](ADR-0015-tours-open-by-default.md) | Tours open for booking by default, with closed dates | Accepted | 2026-12-11 |
| [ADR-0016](ADR-0016-dashboard-reporting-basic.md) | Basic dashboard reporting, with revenue for owners and admins | Accepted | 2026-12-12 |
| [ADR-0017](ADR-0017-websites-and-domains.md) | Business websites from a preset, with plans and domains | Accepted (business-site domains built later) | 2026-12-12 |
| [ADR-0018](ADR-0018-images-on-r2.md) | Images stored on Cloudflare R2, trip photos first | Accepted | 2026-12-13 |
| [ADR-0020](ADR-0020-transfers.md) | Transfers: one-way rides on scheduled trips | Accepted | 2026-12-22 |
| [ADR-0021](ADR-0021-rentals.md) | Rentals: numbered units held over a period | Accepted | 2026-12-22 |
| [ADR-0022](ADR-0022-accommodation.md) | Accommodation: rooms booked by the night | Accepted; pilot business questions open | 2026-12-27 |

ADRs written before 2026-12-09 call the product AGOVA; it is now Kumpas (ADR-0013), and they are not rewritten.
