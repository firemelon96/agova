# PayMongo platform inquiry: draft messages

Drafts for the owner to send to PayMongo (support or partnerships), for the proposed change in
[ADR-0005](decisions/ADR-0005-payments-paymongo-business-accounts.md#proposed-change-paymongo-platforms-linked-accounts).
Fill in the bracketed parts before sending. Do not paste API keys or any secret into a message.

- **Scenario 1** asks whether Kumpas may keep working as it does today, with each business's own
  keys. Send it first, or when Kumpas is not yet a registered business.
- **Scenario 2** applies for PayMongo Platforms (linked accounts). Send it once Kumpas is a
  registered business, or together with scenario 1 if you want both answers at once.

## Scenario 1: confirm the current setup (merchant's own keys)

**Subject:** Confirming PayMongo's terms for a booking software that uses merchants' API keys

Hello PayMongo team,

I am building Kumpas, booking software for tour and activity operators in Palawan. Each operator
uses Kumpas to publish their trips and take bookings online, and can ask guests for a deposit
through their **own** PayMongo account. Kumpas never receives or holds the money: every payment
goes to the operator's account.

Today, the operator's owner enters their PayMongo secret and public keys in Kumpas. Kumpas keeps
the secret key encrypted and uses it only to:

- create a Checkout Session for each deposit, and expire it when the booking's hold ends;
- register one webhook per operator, verify its signature and read the payment's status.

Kumpas does not create refunds or payouts, and never sees card or e-wallet details: guests pay on
PayMongo's checkout page.

Before our pilot operators switch to live keys, could you confirm:

1. Do PayMongo's Terms of Use (including Part IV, "Platform Capability / Account Linking") allow a
   merchant to give their own API keys to a software provider that acts for them as described
   above?
2. If not, is PayMongo Platforms (linked accounts) the setup you require for this case?
3. Is there anything specific to tour and activity operators we should know (restricted
   business categories, required documents)?

We are testing with test-mode keys only. Thank you; I am happy to give more detail or show a
demo.

[Your name]
[Role], Kumpas
[Registered business name, or "business registration in progress"]
[Contact phone or the Kumpas contact address]

## Scenario 2: apply for PayMongo Platforms (linked accounts)

**Subject:** Linked accounts request: Kumpas, booking software for tour operators

Hello PayMongo team,

I would like to request linked accounts (PayMongo Platforms) for Kumpas, booking software for
tour and activity operators in Palawan. Operators publish their trips on Kumpas and take bookings
online; guests can pay a deposit on PayMongo's checkout page. We would like each operator's
payments to go to their **own** PayMongo account, with Kumpas acting for them through linked
accounts, so that Kumpas never holds operators' secret keys. Kumpas does not plan to take a fee from
payments.

About us:

- Business: [registered business name], [business type: sole proprietor, partnership, OPC or
  corporation], [address]
- Expected linked accounts: [number] operators in the pilot, [number] within a year
- Expected volume: about [number] deposits a month, averaging [amount]

Our questions:

1. Can operators with an **existing** PayMongo account be linked through an invitation, and do
   their payments and payouts settle entirely to their own account?
2. Can we create and expire Checkout Sessions, read payments, and register webhooks for a linked
   account (using the `Account-ID` header)? Later we may also need refunds. Which policy contract
   would cover these?
3. Does each linked account's webhook have its own signing secret?
4. Can we test linking and payments in test mode before going live?
5. What does it cost (for example, per linked account per month), and is it fine for a platform
   to take no fee from payments?
6. What documents and steps do you need from us, and how long does the review take?

Thank you. I am happy to set up a call or show a demo.

[Your name]
[Role], [registered business name]
[Contact phone or the Kumpas contact address]
