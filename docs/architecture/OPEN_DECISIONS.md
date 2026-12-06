# AGOVA Open Decisions

These are intentionally unresolved. Claude must not turn them into requirements without owner approval.

| ID | Decision | Recommendation / hypothesis | Required before |
|---|---|---|---|
| PD-001 | First pilot segment | **Decided 2026-12-06:** small and mid-sized Palawan tour and activity operators (island hopping, dive trips, scheduled transfers); other segments after the pilot | MVP backlog approval |
| PD-002 | First booking model | **Decided 2026-12-06:** capacity-based departures, priced per person ([ADR-0004](../decisions/ADR-0004-booking-architecture-capacity-first.md)); first-release scope follows market defaults, revised by the [pilot interviews](../product/pilot-interview-guide.md) | Booking schema/design |
| PD-003 | Booking confirmation | **Decided 2026-12-06 (market default):** instant confirmation by default; an "on request" setting per service lets the business approve each booking | Booking state machine |
| PD-004 | Payment policy | **Decided 2026-12-06 for the first release (market default):** no online payment; staff record deposits and payments (GCash, bank transfer, cash), separate from booking status. Online deposits come with the gateway (PD-005) | Payment implementation |
| PD-005 | First gateway | Compare Xendit and PayMongo merchant onboarding, methods, webhooks, refunds | Payment implementation |
| PD-006 | Merchant account ownership | Business-owned account recommended; verify gateway terms | Provider integration |
| PD-007 | Hosting | VPS is a proposed cost-conscious baseline, not confirmed | Deployment |
| PD-008 | SaaS pricing | Validate with pilot businesses | Billing implementation |
| PD-009 | Widget timing | Hosted booking page first; widget when pilot need is clear | Public experience phase |
| PD-010 | Organization roles | **Decided 2026-12-06:** owner/admin/staff, one transferable owner ([ADR-0012](../decisions/ADR-0012-organization-roles.md)) | Identity and tenancy phase |
| PD-011 | Pilot success criteria | Choose targets from the product brief's success measures | Phase 0 exit / pilot readiness |
