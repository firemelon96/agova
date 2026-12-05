# AGOVA Product Brief

Status: Draft — complete open decisions before implementation.

## Product summary

AGOVA is a multi-tenant booking and scheduling SaaS for service businesses. It helps businesses publish bookable services, manage availability and reservations, coordinate customers, and optionally collect payments.

## Launch and growth

- Initial validation geography: Palawan, Philippines.
- Expansion ambition: broader Philippines, then international markets.
- Initial customer segment: **To confirm**.
- Initial booking model: **To confirm**.

## Users

- Business owner / administrator.
- Business staff.
- Customer / guest.
- AGOVA platform operator.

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

## Open product decisions

| Decision | Status | Notes |
|---|---|---|
| First pilot segment | Open | Interview real Palawan businesses. |
| First booking model | Open | Capacity-based tours are a hypothesis, not a decision. |
| Confirmation policy | Open | Immediate, pending payment, or manual approval. |
| Payment policy | Open | Full payment, deposit, pay-later/offline, or configurable combination. |
| Gateway | Open | Compare Xendit and PayMongo capabilities and onboarding. |
| Merchant account model | Recommended | Business-owned gateway account; verify provider terms and capabilities. |
| Public channel | Recommended | Hosted booking page first; embed widget after validation. |
| Hosting | Open | VPS baseline proposed, not confirmed. |
| SaaS pricing | Open | Validate willingness to pay with pilot customers. |

## Success measures to validate

- Time for a new business to publish its first service.
- Percentage of invited pilot businesses that publish and receive a real booking.
- Booking completion rate.
- Booking administration time saved.
- Failed/abandoned payment rate, if online payments are enabled.
- Support effort per business.
- Pilot willingness to continue/pay.
