# Competitor benchmark: pricing and refund terms

- Checked: 2026-12-27, from each vendor's public pages unless marked otherwise. Prices change;
  check again before relying on them.
- Purpose: input for SaaS pricing (PD-008 in
  [OPEN_DECISIONS.md](../architecture/OPEN_DECISIONS.md)). **Nothing here is a decision.**

## Pricing

| Product | Monthly | Online booking fee | Offline booking fee |
| --- | --- | --- | --- |
| [BookTravel.ph](https://booktravel.ph/pricing/) | ₱1,750, first 6 months free | 2% ("eligible online bookings") | 0% |
| [Bókun](https://www.bokun.io/pricing) | $49 / $149 / $499, plus a limited free plan | 1.5% / 1.25% / 1% | 0% |
| [Rezdy](https://rezdy.com/pricing/) | $49 / $99 / $249 | 3% | $1 / $0.85 / $0.70 per booking (offline or agent) |
| [Checkfront](https://www.checkfront.com/pricing/) | $99 (may vary by region) | 3% | 0% |
| [TrekkSoft](https://www.trekksoft.com/en/pricing) | €49 / €149 / €249, billed annually | 3% / 2.5% / 2% | €1.50 / €1 / €0.50 per booking |
| FareHarbor | None | About 6%, usually paid by the guest ([third-party figure](https://hamzaliaqat.com/blog/best-booking-systems-tour-operators)) | Not confirmed |

Payment processing fees are extra. Rezdy, Checkfront and Bókun (paid plans) let the operator pass
the booking fee on to the guest.

Example: 50 online bookings of ₱3,600 in a month (₱180,000) would cost ₱5,350 on BookTravel.ph
(₱1,750 + 2% = ₱3,600), before payment fees and if every booking is eligible for the 2% fee.

## Closest competitor: BookTravel.ph

- Philippine team, made for local tour operators, [powered by Bókun](https://booktravel.ph/about).
- [Claims](https://booktravel.ph/) 170+ tour operators.
- Lists GCash, GrabPay, Alipay, WeChat Pay and cards; which payment provider it uses was not found.
- Includes a website, booking widgets and distribution through Klook, Viator and GetYourGuide.
  Kumpas has no such distribution.

## Cancellation and refunds

| Product | Cancelling | Refunds |
| --- | --- | --- |
| [Bókun](https://www.bokun.io/terms) | Anytime; notify at least 2 US business days before the next billing month | With Bókun Pay, booking fees are not returned when a guest's booking is cancelled or refunded |
| [Rezdy](https://rezdy.com/booking-software-terms-and-conditions/) | 28 days' written notice | None for a change of mind; unused time for major failures where Australian Consumer Law applies |
| [TrekkSoft](https://www.trekksoft.com/legal/terms-of-service) | 60 days' written notice before renewal | All fees non-refundable |

Refund terms for BookTravel.ph and Checkfront were not found. FareHarbor's subscription refunds do
not apply (no subscription).

## Questions for pilot operators

1. Have you tried BookTravel.ph or another booking system? What did you like or dislike?
2. How many of your bookings come from your own page, walk-ins, agents, and sites such as Klook?
3. Would you rather pay a fixed monthly price or a percentage of each online booking?
