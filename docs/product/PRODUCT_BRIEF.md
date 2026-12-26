# Kumpas Product Brief

Status: Draft. Still open: SaaS pricing and the pilot's success targets ([OPEN_DECISIONS.md](../architecture/OPEN_DECISIONS.md)).

## Product summary

Kumpas is a multi-tenant booking and scheduling SaaS for service businesses. It helps businesses publish bookable services, manage availability and reservations, coordinate customers, and optionally collect payments.

## Launch and growth

- Initial validation geography: Palawan, Philippines.
- Expansion ambition: broader Philippines, then international markets.
- Initial customer segment: small and mid-sized Palawan tour and activity operators (island hopping, dive trips, scheduled transfers), decided 2026-12-06 (PD-001). Amended 2026-12-25: plus one business offering tours, transfers, rentals and accommodation. Other segments come after the pilot, based on evidence.
- Initial booking model: capacity-based departures, priced per person, decided 2026-12-06 (PD-002, ADR-0004). Details come from the [pilot interviews](pilot-interview-guide.md).

## Users

- Business owner / administrator.
- Business staff.
- Customer / guest.
- Kumpas platform operator.

## Problem statement

To validate with pilot businesses: what tools and manual processes do they currently use for availability, booking intake, customer communication, deposits/payments, cancellations, and reporting?

## Value proposition

A practical, reliable place for a business to manage bookings and customer reservations, with a public booking experience that can be shared or embedded.

## Product principles

- Business-first and easy to onboard.
- Reliable availability and no double booking.
- Guest-friendly booking flow.
- Tenant data isolation.
- Provider-independent integrations.
- Start narrow and expand based on evidence.

## MVP boundary

Candidate MVP capabilities:
- Organization/workspace and membership.
- Business profile and service catalog.
- One selected booking/availability model.
- Public hosted booking page.
- Guest booking and booking management.
- Basic email notifications.
- One payment provider only if payment policy and provider fit are confirmed.
- Basic operational reporting.

Out of initial scope unless approved:
- Marketplace discovery.
- Split payouts/commission marketplace.
- Native mobile apps.
- All booking models simultaneously.
- AI features.
- Microservices/Kubernetes/Kafka.

## Product decisions

| Decision | Status | Notes |
|---|---|---|
| First pilot segment | Decided (2026-12-06, amended 2026-12-25) | Small and mid-sized Palawan tour and activity operators, plus one business offering tours, transfers, rentals and accommodation; scale to other segments afterwards. |
| First booking model | Decided (2026-12-06) | Capacity-based departures (ADR-0004). |
| Confirmation policy | Decided (2026-12-06) | Instant for staff and unpaid bookings; paid bookings held 15 minutes until the gateway confirms; "on request" per service. |
| Payment policy | Decided (2026-12-06) | Deposit per service (1–100%) through the gateway; balance on the day; staff record offline payments. |
| Gateway | Decided (2026-12-07) | PayMongo (ADR-0005). |
| Merchant account model | Decided (2026-12-07) | Each business's own PayMongo account (ADR-0005); PayMongo's answer on platform use is still awaited. |
| Public channel | Decided (2026-12-12) | Hosted booking pages and an iframe widget (ADR-0006). |
| Hosting | Decided (2026-12-13) | One VPS with Docker Compose (ADR-0008). |
| SaaS pricing | Open | Validate willingness to pay with pilot customers. |

## Success measures to validate

- Time for a new business to publish its first service.
- Percentage of invited pilot businesses that publish and receive a real booking.
- Booking completion rate.
- Booking administration time saved.
- Failed/abandoned payment rate, if online payments are enabled.
- Support effort per business.
- Pilot willingness to continue/pay.
