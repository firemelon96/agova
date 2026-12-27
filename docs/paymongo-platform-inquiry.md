# PayMongo platform inquiry: draft messages

Drafts for the owner to send to PayMongo (support or partnerships), for the proposed change in
[ADR-0005](decisions/ADR-0005-payments-paymongo-business-accounts.md#proposed-change-paymongo-platforms-linked-accounts).
Fill in the bracketed parts before sending. Do not paste API keys or any secret into a message.

- **Scenario 1** asks whether Kumpas may keep working as it does today, with each business's own
  keys. Send it first; Kumpas does not need to be registered to ask.
- **Scenario 2** applies for PayMongo Platforms (linked accounts). Send it once Kumpas is a
  registered business, or together with scenario 1 if you want both answers at once.

Quotes and rules below were read from PayMongo's public pages on 2026-12-27; check them again if you
send this much later:
[Terms of Use](https://www.paymongo.com/terms),
[WooCommerce guide](https://docs.paymongo.com/docs/payment-channels-ecommerce-plugins-woocommerce),
[use cases](https://docs.paymongo.com/docs/onboarding-aas-use-cases),
[linked accounts](https://docs.paymongo.com/docs/account-settings-linked-accounts).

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

Online deposits stay off for our pilot operators until we have your answer, because your documents
seem to point away from this setup:

- Terms of Use (May 15, 2026), section 1.2: merchants must safeguard their secret keys and, apart
  from the authorized representative, "should not allow another person or entity to access or use"
  their account.
- The WooCommerce guide: "Never enter your secret key on a third-party website or tool."
- The Onboarding-as-a-Service use cases name booking software as an example for child accounts.

We also see other hosted software, such as Prosperna and Mecx-Tech's integration for Cloudbeds,
connect with the merchant's own keys. Could you please confirm in writing:

1. May a merchant enter their own secret key in Kumpas, for the uses described above?
2. If this needs your approval or an agreement, how do we apply?
3. If it is not allowed, which setup do you require? Each payment is for one operator, with no
   split between businesses and no fee to Kumpas.
4. Is there anything specific to tour and activity operators we should know (restricted
   business categories, required documents)?

We are testing with test-mode keys only. Thank you; I am happy to give more detail or show a
demo.

[Your name]
[Role], Kumpas
[Registered business name, or "not yet registered"]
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

1. Can operators with an **existing** PayMongo account be linked? The linked accounts guide says
   invitations are for people without an account, but also that an existing account can accept one.
2. Do an operator's payments and payouts settle entirely to their own account?
3. Can we create and expire Checkout Sessions, read payments, and register webhooks for a linked
   account (using the `Account-ID` header)? Later we may also need refunds. Which access or policy
   contract would cover these?
4. Does each linked account's webhook have its own signing secret?
5. How can we test linking and payments before going live? The guide says invitations made with
   test keys are not stored.
6. Part IV, section 6 of the Terms makes the platform and the linked account jointly liable for
   linked transactions. Does this apply in full when the platform takes no fee and never receives
   the money? Can it be limited by agreement?
7. What does it cost (for example, per linked account per month)? Is it fine for a platform to take
   no fee, given what Part IV, section 10 says about the lowest account linking fee?
8. What documents and steps do you need from us, and how long does the review take?

Thank you. I am happy to set up a call or show a demo.

[Your name]
[Role], [registered business name]
[Contact phone or the Kumpas contact address]
