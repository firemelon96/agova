# AGOVA Open Decisions

These are intentionally unresolved. Claude must not turn them into requirements without owner approval.

| ID | Decision | Recommendation / hypothesis | Required before |
|---|---|---|---|
| PD-001 | First pilot segment | **Decided 2026-12-06:** small and mid-sized Palawan tour and activity operators (island hopping, dive trips, scheduled transfers); other segments after the pilot | MVP backlog approval |
| PD-002 | First booking model | **Decided 2026-12-06:** capacity-based departures, priced per person ([ADR-0004](../decisions/ADR-0004-booking-architecture-capacity-first.md)); first-release scope follows market defaults, revised by the [pilot interviews](../product/pilot-interview-guide.md) | Booking schema/design |
| PD-003 | Booking confirmation | **Decided 2026-12-06:** staff bookings and unpaid guest bookings are confirmed at once; a guest booking that needs payment holds its seats for 15 minutes until the gateway confirms; "on request" services hold seats until the business approves (24 hours) ([ADR-0004](../decisions/ADR-0004-booking-architecture-capacity-first.md)) | Booking state machine |
| PD-004 | Payment policy | **Decided 2026-12-06:** guests pay a deposit set per service (1–100%, 100 = full) through the gateway; the balance is paid on the day. Staff record offline payments (GCash, Maya, bank transfer, cash) from the first slice; online payment arrives with the gateway (PD-005) | Payment implementation |
| PD-005 | First gateway | **Decided 2026-12-07:** PayMongo, with hosted checkout and signed webhooks ([ADR-0005](../decisions/ADR-0005-payments-paymongo-business-accounts.md)); confirm PayMongo's platform terms before going live | Payment implementation |
| PD-006 | Merchant account ownership | **Decided 2026-12-07:** each business's own PayMongo account, connected by its owner; keys stored encrypted ([ADR-0005](../decisions/ADR-0005-payments-paymongo-business-accounts.md)) | Provider integration |
| PD-007 | Hosting | **Decided 2026-12-13:** one VPS (Hostinger KVM 1, Malaysia) with web, API and PostgreSQL in Docker Compose behind the existing nginx, hourly backups to a private R2 bucket ([ADR-0008](../decisions/ADR-0008-deployment-single-vps.md)); on `getkumpas.com` since 2026-12-18, after a subdomain at first | Deployment |
| PD-008 | SaaS pricing | Validate with pilot businesses. Public pricing page shows the pilot offer only: free during the pilot, paid plans announced before it ends, with notice before any charge (owner decision, 2026-12-09). Two plans exist as a setting the Kumpas team switches, without prices or billing: "Booking page and widget" and "Website" (ADR-0017, 2026-12-12) | Billing implementation |
| PD-009 | Widget timing | **Decided 2026-12-12:** the widget is in the MVP, an iframe of the web app's `/embed` pages opened by `embed.js` ([ADR-0006](../decisions/ADR-0006-frontend-channels-embed.md)) | Public experience phase |
| PD-010 | Organization roles | **Decided 2026-12-06:** owner/admin/staff, one transferable owner ([ADR-0012](../decisions/ADR-0012-organization-roles.md)) | Identity and tenancy phase |
| PD-011 | Pilot success criteria | Choose targets from the product brief's success measures | Phase 0 exit / pilot readiness |
